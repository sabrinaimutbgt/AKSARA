-- Repair the nested aggregate in the public transparency RPC.
-- Apply once after prompt_b_finalization_migration.sql.
begin;

create or replace function public.aksara_public_financial_summary(
  p_from date default null,
  p_to date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
begin
  if p_from is not null and p_to is not null and p_to < p_from then
    raise exception 'Rentang tanggal tidak valid.' using errcode = '22023';
  end if;
  select jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'income', coalesce(sum(case when coa.account_type = 'revenue'
      then jl.credit - jl.debit else 0 end), 0)::numeric(16, 2),
    'expenses', coalesce(sum(case when coa.account_type = 'expense'
      then jl.debit - jl.credit else 0 end), 0)::numeric(16, 2),
    'cash_bank_balance', coalesce((
      select sum(jl2.debit - jl2.credit)::numeric(16, 2)
      from public.cash_accounts ca
      join public.journal_lines jl2 on jl2.account_id = ca.account_id
      join public.journal_entries je2 on je2.id = jl2.journal_entry_id
        and je2.status = 'posted'
      where ca.active and (p_to is null or je2.transaction_date <= p_to)
    ), 0),
    'fund_sources', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', source_summary.name,
        'amount', source_summary.amount
      ) order by source_summary.name)
      from (
        select fs.id, fs.name,
          coalesce(sum(case when coa3.id is not null
            then jl3.credit - jl3.debit else 0 end), 0)::numeric(16, 2) as amount
        from public.fund_sources fs
        left join public.income_transactions it
          on it.fund_source_id = fs.id and it.status = 'recorded'
        left join public.journal_entries je3
          on je3.reference_type = 'income_transaction'
          and je3.reference_id = it.id and je3.status = 'posted'
          and (p_from is null or je3.transaction_date >= p_from)
          and (p_to is null or je3.transaction_date <= p_to)
        left join public.journal_lines jl3 on jl3.journal_entry_id = je3.id
        left join public.chart_of_accounts coa3
          on coa3.id = jl3.account_id and coa3.account_type = 'revenue'
        where fs.active
        group by fs.id, fs.name
      ) source_summary
    ), '[]'::jsonb),
    'published_lpj', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'report_id', lpj.report_id, 'document_no', lpj.document_no,
        'version_number', lpj.version_number, 'program_name', lpj.program_name,
        'unit_name', lpj.unit_name, 'fiscal_year', lpj.fiscal_year,
        'published_at', lpj.published_at, 'snapshot', lpj.snapshot
      ) order by lpj.published_at desc), '[]'::jsonb)
      from public.aksara_public_published_lpj() lpj
    ),
    'programs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'program_name', lpj.program_name, 'unit_name', lpj.unit_name,
        'fiscal_year', lpj.fiscal_year,
        'approved_budget', b.approved_budget,
        'realized_amount', b.realized_amount,
        'remaining_amount', b.remaining_amount
      ) order by lpj.program_name, lpj.fiscal_year)
      from public.aksara_public_published_lpj() lpj
      cross join lateral (
        select (lpj.snapshot #>> '{budget,approved_amount}')::numeric(16, 2)
            as approved_budget,
          (lpj.snapshot #>> '{budget,realized_amount}')::numeric(16, 2)
            as realized_amount,
          (lpj.snapshot #>> '{budget,remaining_amount}')::numeric(16, 2)
            as remaining_amount
      ) b
      where (p_from is null or lpj.fiscal_year >= extract(year from p_from)::integer)
        and (p_to is null or lpj.fiscal_year <= extract(year from p_to)::integer)
    ), '[]'::jsonb)
  )
  into result
  from public.journal_entries je
  join public.journal_lines jl on jl.journal_entry_id = je.id
  join public.chart_of_accounts coa on coa.id = jl.account_id
  where je.status = 'posted'
    and (p_from is null or je.transaction_date >= p_from)
    and (p_to is null or je.transaction_date <= p_to);
  return result;
end;
$$;

revoke all on function public.aksara_public_financial_summary(date, date) from public;
grant execute on function public.aksara_public_financial_summary(date, date)
  to anon, authenticated;
notify pgrst, 'reload schema';
commit;
