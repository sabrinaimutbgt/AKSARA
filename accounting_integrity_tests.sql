-- Run after accounting_foundation_migration.sql, operational workflow migrations,
-- and prompt_b_finalization_migration.sql
-- as a database owner in Supabase SQL Editor.
-- Requires a test profile with accounting.journal.create and accounting.journal.post.
-- All records created by this script are rolled back.
begin;

do $$
begin
  if to_regprocedure('public.aksara_create_vendor_payment(text,text,bigint,bigint,bigint,numeric,date,text)')
    is null
    or to_regprocedure('public.aksara_pay_vendor_payment(bigint,bigint)') is null
    or to_regprocedure('public.aksara_create_advance(bigint,bigint,numeric,text,date)') is null
    or to_regprocedure('public.aksara_pay_advance(bigint,bigint)') is null
    or to_regprocedure('public.aksara_submit_advance_settlement(bigint,jsonb,numeric,bigint,text)')
      is null
    or to_regprocedure('public.aksara_verify_advance_settlement(bigint,text,text)') is null then
    raise exception 'Operational workflow migrations must be applied before running integrity tests.';
  end if;
  if to_regprocedure('public.aksara_register_receipt(text,bigint,text,text,text,bigint)')
    is null
    or not exists (
      select 1 from storage.buckets
      where id = 'financial-evidence' and public = false
    ) then
    raise exception 'Private evidence storage migration is missing or the bucket is public.';
  end if;
  if has_table_privilege('authenticated', 'public.receipts', 'INSERT')
    or (
      select count(*) <> 4
      from pg_policies
      where schemaname = 'storage'
        and tablename = 'objects'
        and policyname in (
          'aksara_private_evidence_guard_select',
          'aksara_private_evidence_guard_insert',
          'aksara_private_evidence_guard_update',
          'aksara_private_evidence_guard_delete'
        )
        and permissive = 'RESTRICTIVE'
    ) then
    raise exception 'Receipt metadata or Storage object access policies are not locked down.';
  end if;
  if has_function_privilege(
    'anon',
    'public.aksara_pay_vendor_payment(bigint,bigint)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.aksara_pay_advance(bigint,bigint)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.aksara_create_and_post_journal(text,bigint,text,date,text,uuid,jsonb)',
    'EXECUTE'
  ) then
    raise exception 'A payment RPC or internal journal helper has unsafe execution grants.';
  end if;
  if not (
    select relrowsecurity from pg_class
    where oid = 'public.advance_settlement_items'::regclass
  ) then
    raise exception 'Advance settlement items must have row-level security enabled.';
  end if;
  if to_regprocedure('public.aksara_publish_lpj(bigint,integer,text,text)') is null
    or to_regprocedure('public.aksara_preview_lpj(bigint,integer)') is null
    or to_regprocedure('public.aksara_set_program_reporting_details(bigint,text,date,date,date)') is null
    or to_regprocedure('public.aksara_public_published_lpj()') is null
    or to_regprocedure('public.aksara_public_financial_summary(date,date)') is null then
    raise exception 'LPJ/transparency migration is missing.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'program_reporting_details'
      and column_name = 'responsible_name'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'program_reporting_details'
      and column_name = 'activity_date'
  ) or not has_function_privilege(
    'authenticated',
    'public.aksara_set_program_reporting_details(bigint,text,date,date,date)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.aksara_set_program_reporting_details(bigint,text,date,date,date)',
    'EXECUTE'
  ) or has_table_privilege('authenticated', 'public.program_reporting_details', 'INSERT')
    or has_table_privilege('authenticated', 'public.program_reporting_details', 'UPDATE')
    or has_table_privilege('authenticated', 'public.program_reporting_details', 'DELETE')
    or has_table_privilege('anon', 'public.program_reporting_details', 'SELECT')
    or not (
      select relrowsecurity from pg_class
      where oid = 'public.program_reporting_details'::regclass
    ) then
    raise exception 'LPJ program metadata schema or RPC permissions are incorrect.';
  end if;
  if not has_function_privilege(
    'anon',
    'public.aksara_public_published_lpj()',
    'EXECUTE'
  ) or not has_function_privilege(
    'anon',
    'public.aksara_public_financial_summary(date,date)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.aksara_publish_lpj(bigint,integer,text,text)',
    'EXECUTE'
  ) or has_function_privilege(
    'anon',
    'public.aksara_preview_lpj(bigint,integer)',
    'EXECUTE'
  ) then
    raise exception 'LPJ/transparency RPC grants do not match the public/private boundary.';
  end if;
  if has_table_privilege('authenticated', 'public.audit_logs', 'INSERT')
    or has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE')
    or has_table_privilege('authenticated', 'public.audit_logs', 'DELETE')
    or has_table_privilege('authenticated', 'public.lpj_report_versions', 'INSERT')
    or has_table_privilege('authenticated', 'public.lpj_report_versions', 'UPDATE')
    or has_table_privilege('authenticated', 'public.lpj_report_versions', 'DELETE')
    or not exists (
      select 1 from pg_trigger
      where tgrelid = 'public.lpj_report_versions'::regclass
        and tgname = 'lpj_report_versions_immutable' and not tgisinternal
    ) then
    raise exception 'Audit log or LPJ version immutability protections are missing.';
  end if;
    if not (
      select relrowsecurity from pg_class where oid = 'public.audit_logs'::regclass
    ) or (
      select count(*) <> 7
      from pg_trigger
      where not tgisinternal
        and tgname in (
          'aksara_audit_approval_change',
          'aksara_audit_journal_entry_change',
          'aksara_audit_journal_line_change',
          'aksara_audit_program_reporting_change',
          'aksara_audit_reimbursement_change',
          'aksara_audit_vendor_payment_change',
          'aksara_audit_lpj_report_change'
        )
    ) then
      raise exception 'Required audit event triggers or audit-log RLS are missing.';
    end if;
end;
$$;

do $$
declare
  actor_id uuid;
  period_id bigint;
  period_start date;
  period_end date;
  journal_id bigint;
  test_reference bigint;
  cash_account_id bigint;
  payable_account_id bigint;
  expense_account_id bigint;
begin
  select p.id into actor_id
  from public.profiles p
  where exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_code = ur.role_code
    where ur.profile_id = p.id and rp.permission_code = 'accounting.journal.post'
  )
  and exists (
    select 1
    from public.user_roles ur
    join public.role_permissions rp on rp.role_code = ur.role_code
    where ur.profile_id = p.id and rp.permission_code = 'accounting.journal.create'
  )
  order by p.created_at
  limit 1;

  if actor_id is null then
    raise exception 'Test prerequisite missing: assign accounting.journal.create and accounting.journal.post to a test profile.';
  end if;
  perform set_config('request.jwt.claim.sub', actor_id::text, true);

  select id into period_id
  from public.fiscal_periods
  where status = 'open' and current_date between starts_on and ends_on
  limit 1;

  if period_id is null then
    select candidate::date into period_start
    from generate_series(2200, 2300) as years(year_number)
    cross join lateral (select make_date(year_number, 1, 1) as candidate) dates
    where not exists (
      select 1 from public.fiscal_periods fp
      where daterange(fp.starts_on, fp.ends_on, '[]')
        && daterange(dates.candidate, make_date(years.year_number, 1, 2), '[]')
    )
    limit 1;
    if period_start is null then
      raise exception 'Test prerequisite: no unused future date range available.';
    end if;
    period_end := period_start + 1;
    insert into public.fiscal_periods (code, starts_on, ends_on, created_by)
    values ('TEST-' || gen_random_uuid()::text, period_start, period_end, actor_id)
    returning id into period_id;
  else
    select starts_on into period_start
    from public.fiscal_periods where id = period_id;
    period_end := least(current_date, period_start + 1);
  end if;

  select id into cash_account_id from public.chart_of_accounts where code = '1100';
  select id into payable_account_id from public.chart_of_accounts where code = '2200';
  select id into expense_account_id from public.chart_of_accounts where code = '5900';
  if cash_account_id is null or payable_account_id is null or expense_account_id is null then
    raise exception 'Test prerequisite missing: required seeded chart-of-account rows.';
  end if;

  test_reference := nextval('public.aksara_document_number_seq');
  journal_id := public.aksara_create_journal_entry(
    period_id,
    period_start,
    'Automated integrity test - balanced journal',
    'integrity_test',
    test_reference,
    jsonb_build_array(
      jsonb_build_object('account_id', expense_account_id, 'debit', 125.50, 'credit', 0),
      jsonb_build_object('account_id', payable_account_id, 'debit', 0, 'credit', 125.50)
    )
  );
  perform public.aksara_post_journal_entry(journal_id);

  if not exists (
    select 1 from public.journal_entries
    where id = journal_id and status = 'posted'
      and posted_by = actor_id and posted_at is not null
  ) then
    raise exception 'Balanced journal did not post with its audit metadata.';
  end if;

  begin
    perform public.aksara_create_journal_entry(
      period_id,
      period_start,
      'Automated integrity test - duplicate source',
      'integrity_test',
      test_reference,
      jsonb_build_array(
        jsonb_build_object('account_id', expense_account_id, 'debit', 125.50, 'credit', 0),
        jsonb_build_object('account_id', payable_account_id, 'debit', 0, 'credit', 125.50)
      )
    );
    raise exception 'Duplicate source event was unexpectedly accepted.';
  exception when unique_violation then
    null;
  end;

  begin
    update public.journal_entries set description = 'tampered' where id = journal_id;
    raise exception 'Posted journal mutation was unexpectedly allowed.';
  exception when sqlstate '55000' then
    null;
  end;

  begin
    journal_id := public.aksara_create_journal_entry(
      period_id,
      period_start,
      'Automated integrity test - unbalanced journal',
      'integrity_test',
      test_reference + 1,
      jsonb_build_array(
        jsonb_build_object('account_id', cash_account_id, 'debit', 100, 'credit', 0),
        jsonb_build_object('account_id', payable_account_id, 'debit', 0, 'credit', 99)
      )
    );
    perform public.aksara_post_journal_entry(journal_id);
    raise exception 'Unbalanced journal was unexpectedly accepted for posting.';
  exception when check_violation then
    null;
  end;

  -- Also exercise the deferred database constraint, not only the posting RPC guard.
  begin
    insert into public.journal_entries (
      period_id, transaction_date, description, reference_type, reference_id, created_by
    ) values (
      period_id, period_start, 'Automated integrity test - deferred constraint',
      'integrity_test', test_reference + 2, actor_id
    ) returning id into journal_id;
    insert into public.journal_lines (
      journal_entry_id, line_number, account_id, debit, credit
    ) values
      (journal_id, 1, cash_account_id, 100, 0),
      (journal_id, 2, payable_account_id, 0, 99);
    update public.journal_entries
    set status = 'posted', posted_by = actor_id, posted_at = now()
    where id = journal_id;
    set constraints journal_entry_balance_check, journal_line_balance_check immediate;
    raise exception 'Deferred balance constraint was unexpectedly bypassed.';
  exception when check_violation then
    null;
  end;
end;
$$;

rollback;
