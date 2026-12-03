# AKSARA | Akuntabilitas Sistem Anggaran dan Realisasi

Aplikasi AKSARA untuk mengelola anggaran organisasi, Proker per divisi, persetujuan, dan reimburse. Frontend menggunakan HTML, CSS, dan JavaScript; API Express meneruskan operasi ke Supabase dengan access token pengguna dan izin database.

## ERD

```mermaid
erDiagram
    UNIT_ORGANISASI ||--o{ ANGGARAN : memiliki
    KATEGORI_ANGGARAN ||--o{ ANGGARAN : mengelompokkan
    ANGGARAN ||--o{ REALISASI : mencatat

    UNIT_ORGANISASI {
        bigint id PK
        text nama
        text penanggung_jawab
    }
    KATEGORI_ANGGARAN {
        bigint id PK
        text nama
        text warna
    }
    ANGGARAN {
        bigint id PK
        bigint unit_id FK
        bigint kategori_id FK
        integer tahun
        numeric jumlah_anggaran
        text catatan
    }
    REALISASI {
        bigint id PK
        bigint anggaran_id FK
        date tanggal
        text uraian
        numeric jumlah
        text nomor_bukti
    }
```

Satu unit dan satu kategori dapat memiliki banyak alokasi. Setiap alokasi dapat memiliki banyak transaksi realisasi. Kombinasi unit, kategori, dan tahun dibuat unik; realisasi yang melampaui pagu ditolak oleh backend dan trigger database.

## Struktur folder

```text
.
├── backend/
│   ├── .env
│   ├── apps.js
│   └── schema.sql
└── frontend/
    ├── app.js
    ├── index.html
    └── styles.css
```

## Menjalankan Aplikasi

1. Pastikan URL dan publishable key project berada di `frontend/supabase-config.js`.
2. Jika tabel inti belum pernah dibuat, jalankan `backend/schema.sql` satu kali. **Jangan jalankan ulang** pada project yang sudah memiliki data karena script inti berisi seed dan pembersihan data demo lama.
3. Jalankan `backend/workflow_migration.sql` satu kali. Skrip menambah tabel profil, Proker, reimburse, policy akses, dan daftar Proker contoh per divisi tanpa mengubah anggaran/realisasi yang sudah tersimpan.
4. Untuk fondasi akuntansi baru, jalankan `backend/accounting_foundation_migration.sql` satu kali setelah workflow migration. Migrasi mempertahankan data lama, mengunci penulisan anon pada tabel inti, dan menyiapkan jurnal berpasangan serta RLS.
5. Jalankan `backend/unit_visibility_migration.sql` setelah accounting foundation. Migrasi ini membatasi daftar divisi untuk akun terautentikasi tanpa mengubah data; Admin dan Bendahara dapat melihat semua divisi, sedangkan Anggota/Fungsionaris hanya melihat divisi yang ditugaskan. Daftar divisi tetap tersedia tanpa login untuk pendaftaran.
6. Jalankan `backend/vendor_workflow_migration.sql`, `backend/advance_workflow_migration.sql`, dan `backend/private_evidence_migration.sql` setelah fondasi akuntansi untuk mengaktifkan alur vendor, uang muka, dan bucket bukti privat.
7. Jalankan `backend/prompt_b_finalization_migration.sql` setelah semua migrasi sebelumnya untuk mengaktifkan snapshot/versi LPJ, transparansi aman, dan audit trail tambahan. Jalankan `backend/fix_public_transparency_migration.sql` sesudahnya untuk memperbaiki agregasi sumber dana pada RPC transparansi.
8. Setelah semua migrasi di atas, jalankan `backend/lookup_and_member_role_migration.sql`. Migrasi ini memulihkan SELECT RLS yang diperlukan untuk pilihan divisi/kategori, mengisi divisi/kategori awal yang belum tersedia, membatasi anggota ke unit yang ditugaskan pada Proker/anggaran/realisasi, dan menyelaraskan role anggota lama ke `anggota`; RLS tetap aktif dan baris bisnis/finansial tidak diubah. Seed lookup hanya menambah nama yang belum ada; migrasi aman dijalankan ulang untuk memulihkan pilihan yang kosong. Pastikan role `anggota` sudah tersedia sebelum menjalankannya.
9. Untuk menyiapkan admin pertama, daftarkan akun melalui tombol **Masuk**, ganti email placeholder di `backend/bootstrap_admin.sql`, lalu jalankan skrip itu di SQL Editor. Setelah login sebagai Admin Sistem, atur role dan divisi akun dari formulir **Atur akses** di bagian Program Kerja. Pilihan divisi berasal dari tabel Supabase; aplikasi tidak memakai ID unit/kategori contoh jika tabel kosong.
10. Salin `backend/.env.example` menjadi `backend/.env`. URL Supabase backend harus sama dengan URL di `frontend/supabase-config.js`; server memakai `SUPABASE_PUBLISHABLE_KEY`/`SUPABASE_ANON_KEY`, atau fallback publishable key dari konfigurasi frontend. `SUPABASE_SERVICE_ROLE_KEY` tidak digunakan untuk request aplikasi.
11. Pasang dependensi dan jalankan API dari folder `backend` dengan `npm install` lalu `npm start`. Buka `http://localhost:3000`; jangan membuka frontend melalui Live Server terpisah karena operasi terproteksi memerlukan API Express.

LPJ disusun dari transaksi terverifikasi dan jurnal terkait, lalu diterbitkan sebagai snapshot berversi yang tidak dapat diubah. Sebelum pratinjau, Bendahara harus menyimpan nama penanggung jawab, periode, dan tanggal kegiatan program yang benar; tanggal kegiatan harus berada dalam periode dan tahun fiskal LPJ. Metadata ini berada di tabel terpisah yang hanya dapat dibaca Bendahara agar tidak terbuka melalui RLS data program umum. Rincian RAB menampilkan pagu kategori terkini termasuk revisi yang telah disetujui. Portal publik hanya menerima ringkasan jurnal terposting dan LPJ terbit yang menghilangkan nama penanggung jawab, ringkasan bebas, deskripsi transaksi, dan deskripsi item RAB untuk menghindari kebocoran data pribadi; rincian lengkap hanya ada pada pratinjau Bendahara. Atribusi sumber pemasukan ke tiap program belum dimodelkan, sehingga LPJ hanya menampilkan uang muka yang benar-benar dicairkan dan pengeluaran terverifikasi. Audit log, pratinjau, publikasi, ekspor transaksi, dan bukti internal memerlukan izin Bendahara. Snapshot LPJ dapat dicetak/disimpan sebagai PDF melalui dialog cetak browser; ekspor transaksi tersedia sebagai Excel `.xlsx` dan CSV. Arsip PDF LPJ belum disimpan sebagai lampiran. Bukti transaksi memakai bucket privat, akses melalui API terautentikasi, dan hanya menerima PDF/JPEG/PNG maksimum 10 MB. Pengakuan reimbursement dan vendor saat persetujuan (`on_approval`) telah diterapkan di Supabase setelah konfirmasi pengelola; satu audit event mencatat perubahan tersebut, tetapi `updated_by` kosong karena belum ada profil aplikasi yang terdaftar untuk aktor SQL Editor. Profil aplikasi pertama dan role Bendahara juga telah dibuat atas persetujuan eksplisit; audit mencatat tindakan tersebut dengan `actor_id` kosong karena sesi SQL Editor tidak memiliki identitas aplikasi. Klasifikasi dana, basis pencatatan menyeluruh, pemetaan akun beban serta rekening aktif tetap harus dikonfirmasi/dikonfigurasi. Admin Sistem tidak otomatis memiliki wewenang finansial.

Endpoint `/api/health` memeriksa konektivitas Supabase dan kesiapan RPC transparansi/LPJ publik. Status `migration_required` berarti database terhubung, tetapi migrasi Prompt B atau perbaikan RPC transparansi belum lengkap. Status koneksi diperiksa sebelum data layar dimuat; jika chip menyatakan Supabase terhubung tetapi data gagal dimuat, periksa pesan error pemuatan data dan akses/RLS akun. Jalankan aplikasi dari `http://localhost:3000`, bukan `file://` atau Live Server terpisah.

API finansial utama mencakup:

| Method | Path | Kegunaan |
|---|---|---|
| POST | `/api/reimbursements` | Membuat pengajuan reimbursement |
| POST | `/api/approvals/:id/decision` | Memutuskan satu tahap persetujuan |
| POST | `/api/reimbursements/:id/pay` | Membayar reimbursement dari rekening aktif |
| POST | `/api/vendor-payments` | Membuat dan mengirim pengajuan vendor |
| POST | `/api/vendor-payments/:id/pay` | Membayar vendor setelah persetujuan final |
| POST | `/api/advances` | Membuat dan mengirim pengajuan uang muka |
| POST | `/api/advances/:id/pay` | Mencairkan uang muka setelah persetujuan final |
| POST | `/api/advances/:id/settlements` | Mengirim rincian settlement dan pengembalian sisa |
| POST | `/api/advance-settlements/:id/decision` | Verifikasi atau penolakan settlement oleh Bendahara |
| POST | `/api/evidence/:subjectType/:subjectId` | Mengunggah bukti ke bucket privat |
| GET | `/api/evidence/:receiptId` | Mengunduh bukti setelah pemeriksaan hak akses |
| GET | `/api/health` | Status koneksi Supabase dan kesiapan RPC publik LPJ/transparansi |
| GET | `/api/options` | Pilihan divisi/kategori dengan cakupan akses sesuai role |
| GET | `/api/transparency?from=YYYY-MM-DD&to=YYYY-MM-DD` | Ringkasan finansial publik yang disanitasi |
| GET | `/api/lpj/published` | Daftar snapshot LPJ publik terbaru per program/tahun |
| GET | `/api/lpj/preview?program_id=:id&fiscal_year=:year` | Pratinjau LPJ aktual (Bendahara) |
| PATCH | `/api/programs/:id/reporting-details` | Simpan penanggung jawab dan jadwal kegiatan (Bendahara) |
| POST | `/api/lpj/publish` | Terbitkan versi snapshot LPJ (Bendahara) |
| GET | `/api/audit-logs` | Audit trail (Bendahara) |
| GET | `/api/exports/transactions.csv?from=...&to=...` | Ekspor buku besar CSV (Bendahara) |
| GET | `/api/exports/transactions.xlsx?from=...&to=...` | Ekspor buku besar Excel `.xlsx` (Bendahara) |

Jangan jalankan `backend/browser_access.sql` setelah workflow migration karena skrip itu menonaktifkan RLS dan membuka seluruh operasi CRUD anon. Jangan gunakan service-role key pada frontend atau API. Approval/pembayaran dan jurnal harus diproses melalui RPC yang memeriksa izin.

Uji constraint jurnal dan pemeriksaan skema LPJ melalui `backend/accounting_integrity_tests.sql` setelah seluruh migrasi; skrip memerlukan profil uji dengan izin `accounting.journal.create` dan `accounting.journal.post`, lalu me-rollback seluruh data uji. Pemeriksaan memerlukan database PostgreSQL/Supabase aktif. Detail ERD, tabel, RLS, dan keputusan kebijakan yang masih harus dikonfirmasi ada di [docs/fondasi-akuntansi-database.md](docs/fondasi-akuntansi-database.md). Jika Dashboard tidak tersambung, jalankan migrasi sesuai urutan dan cek pesan pada halaman. Jika login menampilkan `public.profiles` tidak ditemukan, jalankan `backend/repair_profiles.sql` di SQL Editor, lalu masuk ulang. Skrip repair tidak mengubah anggaran/realisasi.