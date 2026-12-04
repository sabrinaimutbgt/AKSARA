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

notify pgrst, 'reload schema';
