-- Apply after accounting_foundation_migration.sql.
-- Public reads remain available for registration; authenticated unit reads are scoped.
do $$
begin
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
      and tablename = 'kategori_anggaran'
      and policyname = 'categories_read_public'
  ) then
    execute 'alter policy categories_read_public on public.kategori_anggaran to anon using (true)';
  else
    execute 'create policy categories_read_public on public.kategori_anggaran for select to anon using (true)';
  end if;
end;
$$;
