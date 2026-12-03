-- Apply once after accounting_foundation_migration.sql.
-- Adds an atomic vendor request, approval recognition, and payout workflow.

insert into public.permissions (code, description)
values ('vendor_payment.request', 'Submit vendor payment requests')
on conflict (code) do nothing;

insert into public.role_permissions (role_code, permission_code)
values ('anggota', 'vendor_payment.request')
on conflict (role_code, permission_code) do nothing;

create or replace function public.aksara_set_reimbursement_policy(p_recognition text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  prior_value text;
begin
  if not public.aksara_has_permission('accounting.policy.manage') then
    raise exception 'Tidak memiliki izin mengatur kebijakan akuntansi.'
      using errcode = '42501';
  end if;
  if p_recognition is null or p_recognition not in ('on_approval', 'on_payment') then
    raise exception 'Kebijakan harus dipilih dan dikonfirmasi sebelum digunakan.'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from public.reimbursements
    where status in ('menunggu', 'disetujui', 'dibayar')
  ) then
    raise exception 'Kebijakan reimbursement tidak dapat diubah setelah alur pengajuan dimulai.'
      using errcode = '23514';
  end if;
  select reimbursement_recognition into prior_value
  from public.accounting_policy_settings where id = 1 for update;
  update public.accounting_policy_settings
  set reimbursement_recognition = p_recognition,
      updated_by = (select auth.uid()), updated_at = now()
  where id = 1;
  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    (select auth.uid()), 'accounting_policy_changed',
    'accounting_policy_settings', '1',
    jsonb_build_object('reimbursement_recognition', prior_value),
    jsonb_build_object('reimbursement_recognition', p_recognition)
  );
end;
$$;

alter table public.vendor_payments
  add column if not exists budget_id bigint
    references public.anggaran(id) on delete restrict,
  add column if not exists recognition_journal_id bigint
    references public.journal_entries(id) on delete restrict,
  add column if not exists payment_journal_id bigint
    references public.journal_entries(id) on delete restrict,
  add column if not exists approved_at timestamptz;

create unique index if not exists vendor_payments_recognition_journal_uidx
  on public.vendor_payments(recognition_journal_id)
  where recognition_journal_id is not null;
create unique index if not exists vendor_payments_payment_journal_uidx
  on public.vendor_payments(payment_journal_id)
  where payment_journal_id is not null;
create index if not exists vendor_payments_owner_created_idx
  on public.vendor_payments(created_by, created_at desc);

alter table public.expenses
  add column if not exists vendor_payment_id bigint
    references public.vendor_payments(id) on delete restrict;
create unique index if not exists expenses_vendor_payment_uidx
  on public.expenses(vendor_payment_id)
  where vendor_payment_id is not null;

drop policy if exists vendor_payments_read_owner_or_finance on public.vendor_payments;
create policy vendor_payments_read_owner_or_finance on public.vendor_payments
for select to authenticated
using (
  created_by = (select auth.uid())
  or public.aksara_has_permission('budget.manage')
);

create or replace function public.aksara_create_vendor_payment(
  p_vendor_name text,
  p_vendor_reference text,
  p_unit_id bigint,
  p_program_id bigint,
  p_budget_id bigint,
  p_amount numeric(16, 2),
  p_due_on date,
  p_description text
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  request_id bigint;
  workflow_id bigint;
  approval_id bigint;
  step smallint := 0;
  required_role text;
  actor_id uuid := (select auth.uid());
begin
  if not public.aksara_has_permission('vendor_payment.request') then
    raise exception 'Tidak memiliki izin mengajukan pembayaran vendor.'
      using errcode = '42501';
  end if;
  if nullif(trim(p_vendor_name), '') is null
    or nullif(trim(p_description), '') is null
    or p_unit_id is null or p_program_id is null or p_budget_id is null
    or p_amount is null or p_amount <= 0 then
    raise exception 'Lengkapi vendor, uraian, unit, program, anggaran, dan nominal yang valid.'
      using errcode = '22023';
  end if;
  if not public.aksara_is_unit_member(p_unit_id)
    or not exists (
      select 1 from public.program_kerja
      where id = p_program_id and unit_id = p_unit_id and aktif
    )
    or not exists (
      select 1 from public.anggaran
      where id = p_budget_id and unit_id = p_unit_id
    ) then
    raise exception 'Program dan anggaran harus aktif dan berasal dari unit pemohon.'
      using errcode = '42501';
  end if;
  select id into workflow_id
  from public.approval_workflows
  where code = 'vendor_payment' and active;
  if workflow_id is null then
    raise exception 'Workflow pembayaran vendor belum dikonfigurasi.'
      using errcode = 'P0002';
  end if;

  insert into public.vendor_payments (
    vendor_name, vendor_reference, unit_id, program_id, budget_id,
    amount, due_on, status, description, created_by
  ) values (
    trim(p_vendor_name), nullif(trim(p_vendor_reference), ''),
    p_unit_id, p_program_id, p_budget_id, p_amount, p_due_on,
    'submitted', trim(p_description), actor_id
  ) returning id into request_id;
  insert into public.expenses (
    vendor_payment_id, unit_id, program_id, budget_id, expense_on,
    description, amount, status, created_by
  ) values (
    request_id, p_unit_id, p_program_id, p_budget_id, coalesce(p_due_on, current_date),
    trim(p_description), p_amount, 'unverified', actor_id
  );

  for required_role in
    select roles.role_code from (values
      (1, 'bendahara'),
      (2, 'ketua_bendahara'),
      (3, 'ketua_organisasi')
    ) as roles(step_number, role_code)
    order by roles.step_number
  loop
    step := step + 1;
    insert into public.approvals (
      workflow_id, subject_type, subject_id, step_number, required_role, amount_snapshot
    ) values (
      workflow_id, 'vendor_payment', request_id, step, required_role, p_amount
    ) returning id into approval_id;
    insert into public.approval_logs (approval_id, event, actor_id, note)
    values (approval_id, 'submitted', actor_id, 'Pengajuan pembayaran vendor dikirim.');
  end loop;

  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, after_data
  ) values (
    actor_id, 'vendor_payment_submitted', 'vendor_payment', request_id::text,
    jsonb_build_object(
      'document_no', (select document_no from public.vendor_payments where id = request_id),
      'amount', p_amount, 'budget_id', p_budget_id, 'status', 'submitted'
    )
  );
  return request_id;
end;
$$;

create or replace function public.aksara_recognize_approved_vendor_payment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  policy_mode text;
  expense_account bigint;
  payable_account bigint;
  journal_id bigint;
  budget_category bigint;
begin
  if old.status is distinct from new.status and new.status = 'approved' then
    select vendor_recognition into policy_mode
    from public.accounting_policy_settings where id = 1 for update;
    if policy_mode is null or policy_mode = 'pending' then
      raise exception 'Tetapkan kebijakan pengakuan vendor yang disetujui organisasi.'
        using errcode = '23514';
    end if;
    select kategori_id into budget_category
    from public.anggaran where id = new.budget_id for share;
    select expense_account_id into expense_account
    from public.transaction_account_mappings
    where category_id = budget_category;
    select id into payable_account
    from public.chart_of_accounts where code = '2200' and active;
    if expense_account is null or payable_account is null then
      raise exception 'Pemetaan akun beban atau akun utang vendor belum tersedia.'
        using errcode = '23514';
    end if;
    new.approved_at := now();
    if policy_mode = 'on_approval' then
      journal_id := public.aksara_create_and_post_journal(
        'vendor_payment', new.id, 'recognition', current_date,
        'Pengakuan utang vendor ' || new.document_no, new.created_by,
        jsonb_build_array(
          jsonb_build_object('account_id', expense_account, 'debit', new.amount, 'credit', 0),
          jsonb_build_object('account_id', payable_account, 'debit', 0, 'credit', new.amount)
        )
      );
      new.recognition_journal_id := journal_id;
    end if;
    insert into public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data
    ) values (
      (select auth.uid()), 'vendor_payment_approved', 'vendor_payment', new.id::text,
      jsonb_build_object('status', old.status),
      jsonb_build_object('status', new.status, 'amount', new.amount,
        'recognition_journal_id', new.recognition_journal_id)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists vendor_payment_recognition_on_approval on public.vendor_payments;
create trigger vendor_payment_recognition_on_approval
before update of status on public.vendor_payments
for each row execute function public.aksara_recognize_approved_vendor_payment();

create or replace function public.aksara_pay_vendor_payment(
  p_vendor_payment_id bigint,
  p_cash_account_id bigint
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  payment public.vendor_payments%rowtype;
  policy_mode text;
  cash_coa_id bigint;
  expense_coa_id bigint;
  payable_coa_id bigint;
  journal_id bigint;
  realization_id bigint;
  budget_category bigint;
  expense_rows integer;
begin
  if not public.aksara_has_permission('payment.manage') then
    raise exception 'Hanya Bendahara yang dapat memproses pembayaran vendor.'
      using errcode = '42501';
  end if;
  select * into payment
  from public.vendor_payments
  where id = p_vendor_payment_id
  for update;
  if not found then
    raise exception 'Pengajuan pembayaran vendor tidak ditemukan.' using errcode = 'P0002';
  end if;
  if payment.status <> 'approved' then
    raise exception 'Pembayaran hanya dapat dilakukan setelah persetujuan final.'
      using errcode = '23514';
  end if;
  if (
    select count(*) = 3 and bool_and(decision = 'approved')
    from public.approvals
    where subject_type = 'vendor_payment' and subject_id = payment.id
  ) is not true then
    raise exception 'Pembayaran menunggu verifikasi dan dua tahap persetujuan.'
      using errcode = '23514';
  end if;
  select vendor_recognition into policy_mode
  from public.accounting_policy_settings where id = 1;
  select ca.account_id into cash_coa_id
  from public.cash_accounts ca where ca.id = p_cash_account_id and ca.active;
  select kategori_id into budget_category
  from public.anggaran where id = payment.budget_id;
  select expense_account_id into expense_coa_id
  from public.transaction_account_mappings where category_id = budget_category;
  select id into payable_coa_id
  from public.chart_of_accounts where code = '2200' and active;
  if policy_mode is null or policy_mode = 'pending' then
    raise exception 'Kebijakan pengakuan vendor belum dikonfirmasi.'
      using errcode = '23514';
  end if;
  if cash_coa_id is null or expense_coa_id is null or payable_coa_id is null then
    raise exception 'Pilih rekening aktif dan konfigurasi akun transaksi sebelum membayar.'
      using errcode = '23514';
  end if;
  if policy_mode = 'on_approval' and payment.recognition_journal_id is null then
    raise exception 'Jurnal pengakuan utang vendor belum tersedia.' using errcode = '23514';
  end if;

  if policy_mode = 'on_payment' then
    journal_id := public.aksara_create_and_post_journal(
      'vendor_payment', payment.id, 'payment', current_date,
      'Pembayaran vendor ' || payment.document_no, payment.created_by,
      jsonb_build_array(
        jsonb_build_object('account_id', expense_coa_id, 'debit', payment.amount, 'credit', 0),
        jsonb_build_object('account_id', cash_coa_id, 'debit', 0, 'credit', payment.amount)
      )
    );
  else
    journal_id := public.aksara_create_and_post_journal(
      'vendor_payment', payment.id, 'payment', current_date,
      'Pelunasan utang vendor ' || payment.document_no, payment.created_by,
      jsonb_build_array(
        jsonb_build_object('account_id', payable_coa_id, 'debit', payment.amount, 'credit', 0),
        jsonb_build_object('account_id', cash_coa_id, 'debit', 0, 'credit', payment.amount)
      )
    );
  end if;
  insert into public.realisasi (anggaran_id, tanggal, uraian, jumlah, nomor_bukti)
  values (
    payment.budget_id, current_date, payment.description, payment.amount, payment.vendor_reference
  ) returning id into realization_id;
  update public.vendor_payments
  set status = 'paid', cash_account_id = p_cash_account_id, paid_on = current_date,
      payment_journal_id = journal_id
  where id = payment.id;
  update public.expenses
  set status = 'posted', realization_id = realization_id, expense_on = current_date,
      verified_by = (select auth.uid())
  where vendor_payment_id = payment.id;
  get diagnostics expense_rows = row_count;
  if expense_rows <> 1 then
    raise exception 'Catatan beban untuk pembayaran vendor tidak ditemukan.'
      using errcode = '23514';
  end if;
  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    (select auth.uid()), 'vendor_payment_paid', 'vendor_payment', payment.id::text,
    jsonb_build_object('status', payment.status),
    jsonb_build_object('status', 'paid', 'amount', payment.amount,
      'cash_account_id', p_cash_account_id, 'payment_journal_id', journal_id,
      'realization_id', realization_id)
  );
end;
$$;

create or replace function public.aksara_set_vendor_policy(p_recognition text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  prior_value text;
begin
  if not public.aksara_has_permission('accounting.policy.manage') then
    raise exception 'Tidak memiliki izin mengatur kebijakan akuntansi.'
      using errcode = '42501';
  end if;
  if p_recognition is null or p_recognition not in ('on_approval', 'on_payment') then
    raise exception 'Pilih kebijakan yang telah disetujui organisasi.'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from public.vendor_payments
    where status in ('submitted', 'approved', 'paid')
  ) then
    raise exception 'Kebijakan vendor tidak dapat diubah setelah alur pengajuan dimulai.'
      using errcode = '23514';
  end if;
  select vendor_recognition into prior_value
  from public.accounting_policy_settings where id = 1 for update;
  update public.accounting_policy_settings
  set vendor_recognition = p_recognition,
      updated_by = (select auth.uid()), updated_at = now()
  where id = 1;
  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    (select auth.uid()), 'accounting_vendor_policy_changed',
    'accounting_policy_settings', '1',
    jsonb_build_object('vendor_recognition', prior_value),
    jsonb_build_object('vendor_recognition', p_recognition)
  );
end;
$$;

revoke all on function public.aksara_create_vendor_payment(text, text, bigint, bigint, bigint, numeric, date, text)
  from public, anon;
grant execute on function public.aksara_create_vendor_payment(text, text, bigint, bigint, bigint, numeric, date, text)
  to authenticated;
revoke all on function public.aksara_recognize_approved_vendor_payment()
  from public, anon, authenticated;
revoke all on function public.aksara_pay_vendor_payment(bigint, bigint)
  from public, anon;
grant execute on function public.aksara_pay_vendor_payment(bigint, bigint)
  to authenticated;
revoke all on function public.aksara_set_vendor_policy(text) from public, anon;
grant execute on function public.aksara_set_vendor_policy(text) to authenticated;
