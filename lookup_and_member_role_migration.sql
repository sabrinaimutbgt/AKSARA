-- Apply after all other AKSARA migrations. Safe to re-run to restore lookup seeds.
-- Restores safe lookup reads while keeping RLS enabled and aligns legacy member
-- assignments with the existing anggota role. No financial records are changed.
begin;

do $$
begin
  if not exists (select 1 from public.roles where code = 'anggota') then
    raise exception 'Peran anggota harus tersedia sebelum migrasi ini dijalankan.';
  end if;
end;
$$;

insert into public.unit_organisasi (nama, penanggung_jawab)
values
  ('Pimpinan', 'Ketua atau pimpinan organisasi'),
  ('HRD', 'Koordinator HRD'),
  ('Perusahaan', 'Koordinator perusahaan'),
  ('Kesma', 'Koordinator Kesma'),
  ('Sekretariat', 'Bendahara organisasi'),
  ('PSDM', 'Koordinator PSDM'),
  ('Humas', 'Koordinator Humas'),
  ('Lainnya', 'Unit lainnya')
on conflict (nama) do nothing;

insert into public.kategori_anggaran (nama, warna)
values
  ('Kas', '#c9688d'),
  ('Iuran', '#d788a2'),
  ('Dana Dekanat', '#a9789e'),
  ('Sponsor', '#d68b79'),
  ('Donasi', '#bb7895'),
  ('Lainnya', '#927c9d')
on conflict (nama) do nothing;

alter table public.unit_organisasi enable row level security;
alter table public.kategori_anggaran enable row level security;
alter table public.program_kerja enable row level security;
alter table public.anggaran enable row level security;
alter table public.realisasi enable row level security;

grant usage on schema public to anon, authenticated;
grant select on public.unit_organisasi, public.kategori_anggaran to anon, authenticated;

do $$
begin
  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'unit_organisasi'
      and policyname = 'units_read_public'
  ) then
    execute 'alter policy units_read_public on public.unit_organisasi to anon using (true)';
  else
    execute 'create policy units_read_public on public.unit_organisasi for select to anon using (true)';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'unit_organisasi'
      and policyname = 'units_read_authenticated'
  ) then
    execute 'alter policy units_read_authenticated on public.unit_organisasi to authenticated using (public.aksara_has_permission(''access.manage'') or public.aksara_has_permission(''budget.manage'') or public.aksara_is_unit_member(id))';
  else
    execute 'create policy units_read_authenticated on public.unit_organisasi for select to authenticated using (public.aksara_has_permission(''access.manage'') or public.aksara_has_permission(''budget.manage'') or public.aksara_is_unit_member(id))';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'kategori_anggaran'
      and policyname = 'categories_read_public'
  ) then
    execute 'alter policy categories_read_public on public.kategori_anggaran to anon using (true)';
  else
    execute 'create policy categories_read_public on public.kategori_anggaran for select to anon using (true)';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'kategori_anggaran'
      and policyname = 'categories_read_authenticated'
  ) then
    execute 'alter policy categories_read_authenticated on public.kategori_anggaran to authenticated using (true)';
  else
    execute 'create policy categories_read_authenticated on public.kategori_anggaran for select to authenticated using (true)';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'program_kerja'
      and policyname = 'proker_read_authenticated'
  ) then
    execute 'alter policy proker_read_authenticated on public.program_kerja to authenticated using (public.aksara_has_permission(''budget.manage'') or public.aksara_is_unit_member(unit_id))';
  else
    execute 'create policy proker_read_authenticated on public.program_kerja for select to authenticated using (public.aksara_has_permission(''budget.manage'') or public.aksara_is_unit_member(unit_id))';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'anggaran'
      and policyname = 'budgets_read_authenticated'
  ) then
    execute 'alter policy budgets_read_authenticated on public.anggaran to authenticated using (public.aksara_has_permission(''budget.manage'') or public.aksara_is_unit_member(unit_id))';
  else
    execute 'create policy budgets_read_authenticated on public.anggaran for select to authenticated using (public.aksara_has_permission(''budget.manage'') or public.aksara_is_unit_member(unit_id))';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'realisasi'
      and policyname = 'realizations_read_authenticated'
  ) then
    execute 'alter policy realizations_read_authenticated on public.realisasi to authenticated using (public.aksara_has_permission(''budget.manage'') or exists (select 1 from public.anggaran as budget where budget.id = anggaran_id and public.aksara_is_unit_member(budget.unit_id)))';
  else
    execute 'create policy realizations_read_authenticated on public.realisasi for select to authenticated using (public.aksara_has_permission(''budget.manage'') or exists (select 1 from public.anggaran as budget where budget.id = anggaran_id and public.aksara_is_unit_member(budget.unit_id)))';
  end if;
end;
$$;

insert into public.role_permissions (role_code, permission_code)
select 'anggota', permission_code
from public.role_permissions
where role_code = 'fungsionaris'
on conflict (role_code, permission_code) do nothing;

-- Merge duplicate legacy assignments before converting remaining member roles.
delete from public.user_roles as legacy
using public.user_roles as current_member
where legacy.role_code = 'fungsionaris'
  and current_member.role_code = 'anggota'
  and current_member.profile_id = legacy.profile_id
  and current_member.unit_id is not distinct from legacy.unit_id;

update public.user_roles
set role_code = 'anggota'
where role_code = 'fungsionaris';

delete from public.role_permissions
where role_code = 'fungsionaris';

-- Keep the legacy catalog row intact; it has no active assignments or permissions.

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  selected_unit_id bigint;
begin
  select id into selected_unit_id
  from public.unit_organisasi
  where nama = new.raw_user_meta_data ->> 'unit_nama';

  insert into public.profiles (id, nama, unit_id)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'nama', split_part(new.email, '@', 1)),
    selected_unit_id
  )
  on conflict (id) do nothing;

  insert into public.user_roles (profile_id, role_code, unit_id)
  values (new.id, 'anggota', null)
  on conflict do nothing;

  if selected_unit_id is not null then
    insert into public.unit_members (unit_id, profile_id, is_primary)
    values (selected_unit_id, new.id, true)
    on conflict (unit_id, profile_id) do nothing;
  end if;

  return new;
end;
$$;

commit;
