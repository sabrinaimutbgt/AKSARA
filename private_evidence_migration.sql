-- Apply once after accounting_foundation_migration.sql.
-- Private financial evidence is accessed through authenticated API routes.

insert into storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
) values (
  'financial-evidence', 'financial-evidence', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png']::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.aksara_can_view_receipt(
  p_subject_type text,
  p_subject_id bigint
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if public.aksara_has_permission('budget.manage') then
    return true;
  end if;
  if exists (
    select 1 from public.approvals a
    where a.subject_type = p_subject_type
      and a.subject_id = p_subject_id
      and a.decision = 'pending'
      and (
        (a.required_role = 'ketua_bendahara'
          and public.aksara_has_permission('approval.level1'))
        or (a.required_role = 'ketua_organisasi'
          and public.aksara_has_permission('approval.level2'))
      )
  ) then
    return true;
  end if;
  case p_subject_type
    when 'reimbursement' then
      return exists (
        select 1 from public.reimbursements
        where id = p_subject_id and pemohon_id = (select auth.uid())
      );
    when 'advance_settlement' then
      return exists (
        select 1 from public.advance_settlements s
        join public.advances a on a.id = s.advance_id
        where s.id = p_subject_id and a.requested_by = (select auth.uid())
      );
    when 'vendor_payment' then
      return exists (
        select 1 from public.vendor_payments
        where id = p_subject_id and created_by = (select auth.uid())
      );
    when 'expense' then
      return exists (
        select 1 from public.expenses
        where id = p_subject_id and created_by = (select auth.uid())
      );
    else
      return false;
  end case;
end;
$$;

create or replace function public.aksara_can_view_storage_evidence(p_storage_path text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.receipts r
    where r.storage_bucket = 'financial-evidence'
      and r.storage_path = p_storage_path
      and public.aksara_can_view_receipt(
        case
          when r.reimbursement_id is not null then 'reimbursement'
          when r.advance_settlement_id is not null then 'advance_settlement'
          when r.vendor_payment_id is not null then 'vendor_payment'
          when r.expense_id is not null then 'expense'
        end,
        coalesce(r.reimbursement_id, r.advance_settlement_id,
          r.vendor_payment_id, r.expense_id)
      )
  );
$$;

create or replace function public.aksara_can_attach_receipt(
  p_subject_type text,
  p_subject_id bigint
)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if public.aksara_has_permission('budget.manage') then
    return true;
  end if;
  case p_subject_type
    when 'reimbursement' then
      return exists (
        select 1 from public.reimbursements
        where id = p_subject_id and pemohon_id = (select auth.uid())
          and status = 'menunggu'
      );
    when 'advance_settlement' then
      return exists (
        select 1 from public.advance_settlements s
        join public.advances a on a.id = s.advance_id
        where s.id = p_subject_id and a.requested_by = (select auth.uid())
          and s.status = 'submitted'
      );
    when 'vendor_payment' then
      return exists (
        select 1 from public.vendor_payments
        where id = p_subject_id and created_by = (select auth.uid())
          and status in ('submitted', 'approved')
      );
    when 'expense' then
      return exists (
        select 1 from public.expenses
        where id = p_subject_id and created_by = (select auth.uid())
          and status = 'unverified'
      );
    else
      return false;
  end case;
end;
$$;

create or replace function public.aksara_register_receipt(
  p_subject_type text,
  p_subject_id bigint,
  p_storage_path text,
  p_original_filename text,
  p_content_type text,
  p_file_size_bytes bigint
)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  receipt_id bigint;
  actor_id uuid := (select auth.uid());
begin
  if p_subject_type not in (
    'reimbursement', 'advance_settlement', 'vendor_payment', 'expense'
  ) or p_subject_type is null
    or not public.aksara_can_attach_receipt(p_subject_type, p_subject_id) then
    raise exception 'Tidak memiliki izin melampirkan bukti pada transaksi ini.'
      using errcode = '42501';
  end if;
  if p_storage_path is null
    or split_part(p_storage_path, '/', 1) <> actor_id::text
    or nullif(trim(p_original_filename), '') is null
    or length(p_original_filename) > 255
    or p_content_type is null
    or p_content_type not in ('application/pdf', 'image/jpeg', 'image/png')
    or p_file_size_bytes is null or p_file_size_bytes < 1
    or p_file_size_bytes > 10485760 then
    raise exception 'Metadata bukti tidak valid atau melewati batas ukuran/format.'
      using errcode = '22023';
  end if;

  insert into public.receipts (
    reimbursement_id, advance_settlement_id, vendor_payment_id, expense_id,
    storage_bucket, storage_path, original_filename, content_type,
    file_size_bytes, uploaded_by
  ) values (
    case when p_subject_type = 'reimbursement' then p_subject_id end,
    case when p_subject_type = 'advance_settlement' then p_subject_id end,
    case when p_subject_type = 'vendor_payment' then p_subject_id end,
    case when p_subject_type = 'expense' then p_subject_id end,
    'financial-evidence', p_storage_path, trim(p_original_filename),
    p_content_type, p_file_size_bytes, actor_id
  ) returning id into receipt_id;
  insert into public.audit_logs (
    actor_id, action, entity_type, entity_id, after_data
  ) values (
    actor_id, 'receipt_uploaded', p_subject_type, p_subject_id::text,
    jsonb_build_object('receipt_id', receipt_id, 'filename', trim(p_original_filename),
      'content_type', p_content_type, 'file_size_bytes', p_file_size_bytes)
  );
  return receipt_id;
end;
$$;

alter table public.receipts enable row level security;
revoke all on public.receipts from anon, authenticated;
grant select on public.receipts to authenticated;
drop policy if exists receipts_read_authorized_parent on public.receipts;
create policy receipts_read_authorized_parent on public.receipts
for select to authenticated
using (public.aksara_can_view_receipt(
  case
    when reimbursement_id is not null then 'reimbursement'
    when advance_settlement_id is not null then 'advance_settlement'
    when vendor_payment_id is not null then 'vendor_payment'
    when expense_id is not null then 'expense'
  end,
  coalesce(reimbursement_id, advance_settlement_id, vendor_payment_id, expense_id)
));

drop policy if exists aksara_private_evidence_select on storage.objects;
create policy aksara_private_evidence_select on storage.objects
for select to authenticated
using (
  bucket_id = 'financial-evidence'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or public.aksara_has_permission('budget.manage')
    or public.aksara_can_view_storage_evidence(name)
  )
);
drop policy if exists aksara_private_evidence_insert on storage.objects;
create policy aksara_private_evidence_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'financial-evidence'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists aksara_private_evidence_guard_select on storage.objects;
create policy aksara_private_evidence_guard_select on storage.objects
as restrictive for select to public
using (
  case
    when bucket_id <> 'financial-evidence' then true
    when (select auth.uid()) is null then false
    else (storage.foldername(name))[1] = (select auth.uid())::text
      or public.aksara_has_permission('budget.manage')
      or public.aksara_can_view_storage_evidence(name)
  end
);
drop policy if exists aksara_private_evidence_guard_insert on storage.objects;
create policy aksara_private_evidence_guard_insert on storage.objects
as restrictive for insert to public
with check (
  case
    when bucket_id <> 'financial-evidence' then true
    when (select auth.uid()) is null then false
    else (storage.foldername(name))[1] = (select auth.uid())::text
  end
);
drop policy if exists aksara_private_evidence_guard_update on storage.objects;
create policy aksara_private_evidence_guard_update on storage.objects
as restrictive for update to public
using (bucket_id <> 'financial-evidence')
with check (bucket_id <> 'financial-evidence');
drop policy if exists aksara_private_evidence_guard_delete on storage.objects;
create policy aksara_private_evidence_guard_delete on storage.objects
as restrictive for delete to public
using (bucket_id <> 'financial-evidence');

revoke all on function public.aksara_can_view_receipt(text, bigint)
  from public, anon;
grant execute on function public.aksara_can_view_receipt(text, bigint)
  to authenticated;
revoke all on function public.aksara_can_attach_receipt(text, bigint)
  from public, anon;
grant execute on function public.aksara_can_attach_receipt(text, bigint)
  to authenticated;
revoke all on function public.aksara_can_view_storage_evidence(text)
  from public, anon;
grant execute on function public.aksara_can_view_storage_evidence(text)
  to authenticated;
revoke all on function public.aksara_register_receipt(text, bigint, text, text, text, bigint)
  from public, anon;
grant execute on function public.aksara_register_receipt(text, bigint, text, text, text, bigint)
  to authenticated;
