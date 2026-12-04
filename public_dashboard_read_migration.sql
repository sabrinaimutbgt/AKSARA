-- Paparkan hanya angka alokasi dan transaksi realisasi yang dipakai dashboard publik.
create or replace function public.aksara_public_dashboard()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', budget.id,
      'tahun', budget.tahun,
      'jumlah_anggaran', budget.jumlah_anggaran,
      'catatan', null,
      'unit_organisasi', jsonb_build_object(
        'id', unit.id,
        'nama', unit.nama
      ),
      'kategori_anggaran', jsonb_build_object(
        'id', category.id,
        'nama', category.nama,
        'warna', category.warna
      ),
      'realisasi', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', realization.id,
            'tanggal', realization.tanggal,
            'uraian', realization.uraian,
            'jumlah', realization.jumlah,
            'nomor_bukti', realization.nomor_bukti
          ) order by realization.tanggal desc, realization.id desc
        )
        from public.realisasi realization
        where realization.anggaran_id = budget.id
      ), '[]'::jsonb)
    ) order by budget.tahun desc, budget.created_at desc
  ), '[]'::jsonb)
  from public.anggaran budget
  join public.unit_organisasi unit on unit.id = budget.unit_id
  join public.kategori_anggaran category on category.id = budget.kategori_id;
$$;

revoke all on function public.aksara_public_dashboard() from public;
grant execute on function public.aksara_public_dashboard() to anon, authenticated;

create or replace function public.aksara_public_pending_inputs(
  p_from date default null,
  p_to date default null
)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with pending_inputs as (
    select
      'Permohonan anggaran'::text as input_type,
      case request.status
        when 'draft' then 'Draft'
        else 'Menunggu persetujuan'
      end::text as status_label,
      count(distinct request.id)::integer as record_count,
      coalesce(sum(item.requested_amount), 0)::numeric(16, 2) as amount
    from public.budget_requests request
    left join public.budget_items item on item.request_id = request.id
    where request.status in ('draft', 'submitted')
      and (p_from is null or request.created_at::date >= p_from)
      and (p_to is null or request.created_at::date <= p_to)
    group by request.status

    union all

    select 'Revisi anggaran', 'Menunggu persetujuan', count(*)::integer,
      coalesce(sum(revision.revised_amount - revision.previous_amount), 0)::numeric(16, 2)
    from public.budget_revisions revision
    where revision.status = 'submitted'
      and (p_from is null or revision.created_at::date >= p_from)
      and (p_to is null or revision.created_at::date <= p_to)

    union all

    select 'Reimbursement',
      case reimbursement.status
        when 'menunggu' then 'Menunggu persetujuan'
        else 'Disetujui, menunggu pembayaran'
      end,
      count(*)::integer, coalesce(sum(reimbursement.jumlah), 0)::numeric(16, 2)
    from public.reimbursements reimbursement
    where reimbursement.status in ('menunggu', 'disetujui')
      and (p_from is null or reimbursement.created_at::date >= p_from)
      and (p_to is null or reimbursement.created_at::date <= p_to)
    group by reimbursement.status

    union all

    select 'Pembayaran vendor',
      case payment.status
        when 'submitted' then 'Menunggu persetujuan'
        else 'Disetujui, menunggu pembayaran'
      end,
      count(*)::integer, coalesce(sum(payment.amount), 0)::numeric(16, 2)
    from public.vendor_payments payment
    where payment.status in ('submitted', 'approved')
      and (p_from is null or payment.created_at::date >= p_from)
      and (p_to is null or payment.created_at::date <= p_to)
    group by payment.status

    union all

    select 'Uang muka',
      case advance.status
        when 'draft' then 'Draft'
        when 'submitted' then 'Menunggu persetujuan'
        when 'approved' then 'Disetujui, menunggu pencairan'
        else 'Sudah dicairkan, menunggu pertanggungjawaban'
      end,
      count(*)::integer, coalesce(sum(advance.amount), 0)::numeric(16, 2)
    from public.advances advance
    where advance.status in ('draft', 'submitted', 'approved', 'paid', 'settlement_pending')
      and (p_from is null or advance.created_at::date >= p_from)
      and (p_to is null or advance.created_at::date <= p_to)
    group by advance.status

    union all

    select 'Pertanggungjawaban uang muka',
      case settlement.status
        when 'submitted' then 'Menunggu verifikasi'
        else 'Terverifikasi, menunggu posting'
      end,
      count(*)::integer,
      coalesce(sum(settlement.spent_amount + settlement.additional_due - settlement.returned_amount), 0)::numeric(16, 2)
    from public.advance_settlements settlement
    where settlement.status in ('submitted', 'verified')
      and (p_from is null or settlement.created_at::date >= p_from)
      and (p_to is null or settlement.created_at::date <= p_to)
    group by settlement.status

    union all

    select 'Pemasukan tersimpan', 'Draft', count(*)::integer,
      coalesce(sum(income.amount), 0)::numeric(16, 2)
    from public.income_transactions income
    where income.status = 'draft'
      and (p_from is null or income.created_at::date >= p_from)
      and (p_to is null or income.created_at::date <= p_to)

    union all

    select 'Pengeluaran tersimpan',
      case expense.status
        when 'unverified' then 'Belum diverifikasi'
        else 'Terverifikasi, menunggu posting'
      end,
      count(*)::integer, coalesce(sum(expense.amount), 0)::numeric(16, 2)
    from public.expenses expense
    where expense.status in ('unverified', 'verified')
      and (p_from is null or expense.created_at::date >= p_from)
      and (p_to is null or expense.created_at::date <= p_to)
    group by expense.status
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'type', input_type,
      'status', status_label,
      'count', record_count,
      'amount', amount
    ) order by input_type, status_label
  ), '[]'::jsonb)
  from pending_inputs
  where record_count > 0;
$$;

revoke all on function public.aksara_public_pending_inputs(date, date) from public;
grant execute on function public.aksara_public_pending_inputs(date, date) to anon, authenticated;

notify pgrst, 'reload schema';
