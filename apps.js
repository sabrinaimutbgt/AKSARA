const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { createClient } = require('@supabase/supabase-js');
const ExcelJS = require('exceljs');

const app = express();
const port = Number(process.env.PORT || 3000);
const frontendPath = fs.existsSync(path.join(__dirname, '..', 'frontend')) ? path.join(__dirname, '..', 'frontend') : __dirname;
const frontendConfigSource = fs.readFileSync(
  path.join(frontendPath, 'supabase-config.js'),
  'utf8'
);
const frontendSupabaseUrl = frontendConfigSource.match(/\burl:\s*(['"])(.*?)\1/)?.[2];
const frontendSupabaseKey = frontendConfigSource.match(/\banonKey:\s*(['"])(.*?)\1/)?.[2];
const configuredSupabaseUrl = process.env.SUPABASE_URL || frontendSupabaseUrl;
const supabaseUrl = configuredSupabaseUrl;
const supabaseKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  frontendSupabaseKey;

if (!frontendSupabaseUrl || !frontendSupabaseKey) {
  throw new Error(
    'frontend/supabase-config.js harus memuat URL dan publishable key Supabase yang valid.'
  );
}
if (process.env.SUPABASE_URL && process.env.SUPABASE_URL !== frontendSupabaseUrl) {
  throw new Error(
    'SUPABASE_URL backend harus sama dengan project URL di frontend/supabase-config.js.'
  );
}
if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    'Konfigurasi URL dan publishable key Supabase tidak lengkap.'
  );
}

const publicClient = createClient(supabaseUrl, supabaseKey, {
  auth: { autoRefreshToken: false, persistSession: false }
});

app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'https://images.unsplash.com'],
      connectSrc: ["'self'", 'https://*.supabase.co'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use('/api/', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false
}));
app.use(express.json({ limit: '1mb' }));

function createUserClient(accessToken) {
  return createClient(supabaseUrl, supabaseKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      headers: { Authorization: `Bearer ${accessToken}` }
    }
  });
}

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function requireAuthentication(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({ error: 'Autentikasi diperlukan.' });
  }

  const accessToken = match[1];
  const client = createUserClient(accessToken);

  client.auth.getUser(accessToken).then(({ data, error }) => {
    if (error || !data.user) {
      return res.status(401).json({ error: 'Sesi tidak valid atau kedaluwarsa.' });
    }
    req.supabase = client;
    req.user = data.user;
    next();
  }).catch(next);
}

function optionalAuthentication(req, res, next) {
  if (!req.get('authorization')) return next();
  return requireAuthentication(req, res, next);
}

function requirePermission(permission) {
  return asyncRoute(async (req, res, next) => {
    const { data, error } = await req.supabase.rpc(
      'aksara_has_permission',
      { required_permission: permission }
    );
    if (error) {
      return res.status(503).json({
        error: 'Pemeriksaan izin gagal. Pastikan migrasi accounting foundation sudah diterapkan.'
      });
    }
    if (data !== true) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin untuk tindakan ini.' });
    }
    next();
  });
}

function invalidRequest(res, message) {
  return res.status(400).json({ error: message });
}

function sendDatabaseError(res, error) { console.error('Database operation failed', { code: error.code });
  const status = error.code === '42501' ? 403
    : error.code === '23505' ? 409
      : error.code === 'PGRST116' ? 404
        : error.code?.startsWith('23') ? 400 : 500;
  return res.status(status).json({
    error: status === 500
      ? 'Operasi database gagal. Periksa konfigurasi dan log server.'
      : error.message
  });
}

app.get('/api/health', asyncRoute(async (_req, res) => {
  const [
    unitsResult,
    categoriesResult,
    publishedLpjResult,
    transparencyResult
  ] = await Promise.all([
    publicClient.from('unit_organisasi').select('id', { head: true, count: 'exact' }),
    publicClient.from('kategori_anggaran').select('id', { head: true, count: 'exact' }),
    publicClient.rpc('aksara_public_published_lpj'),
    publicClient.rpc('aksara_public_financial_summary', { p_from: null, p_to: null })
  ]);
  if (unitsResult.error) {
    return res.status(503).json({
      status: 'unavailable',
      database: 'disconnected',
      error: 'Koneksi database Supabase gagal.'
    });
  }
  const features = {
    lookups: !categoriesResult.error && unitsResult.count > 0 && categoriesResult.count > 0,
    publishedLpj: !publishedLpjResult.error,
    transparency: !transparencyResult.error
  };
  const ready = Object.values(features).every(Boolean);
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'migration_required',
    database: 'connected',
    features
  });
}));

app.get('/api/options', optionalAuthentication, asyncRoute(async (req, res) => {
  const client = req.supabase || publicClient;
  const [unitsResult, categoriesResult] = await Promise.all([
    client.from('unit_organisasi').select('id, nama').order('nama'),
    client.from('kategori_anggaran').select('id, nama, warna').order('nama')
  ]);
  if (unitsResult.error) return sendDatabaseError(res, unitsResult.error);
  if (categoriesResult.error) return sendDatabaseError(res, categoriesResult.error);

  let units = unitsResult.data;
  if (req.user) {
    const [adminPermission, financePermission] = await Promise.all([
      req.supabase.rpc('aksara_has_permission', { required_permission: 'access.manage' }),
      req.supabase.rpc('aksara_has_permission', { required_permission: 'budget.manage' })
    ]);
    if (adminPermission.error || financePermission.error) {
      return res.status(503).json({
        error: 'Pemeriksaan akses divisi gagal. Pastikan migrasi accounting foundation sudah diterapkan.'
      });
    }

    if (adminPermission.data !== true && financePermission.data !== true) {
      const [profileResult, membershipsResult] = await Promise.all([
        req.supabase.from('profiles')
          .select('unit_id')
          .eq('id', req.user.id)
          .maybeSingle(),
        req.supabase.from('unit_members')
          .select('unit_id')
          .eq('profile_id', req.user.id)
          .eq('active', true)
      ]);
      if (profileResult.error) return sendDatabaseError(res, profileResult.error);
      if (membershipsResult.error) return sendDatabaseError(res, membershipsResult.error);

      const allowedUnitIds = new Set(
        [profileResult.data?.unit_id, ...membershipsResult.data.map(({ unit_id }) => unit_id)]
          .filter((unitId) => unitId !== null && unitId !== undefined)
          .map(Number)
      );
      units = units.filter((unit) => allowedUnitIds.has(Number(unit.id)));
    }
  }

  res.json({ units, categories: categoriesResult.data || [] });
}));

app.get('/api/dashboard', asyncRoute(async (_req, res) => {
  const { data, error } = await publicClient.rpc('aksara_public_dashboard');
  if (error) return sendDatabaseError(res, error);
  res.set('Cache-Control', 'no-store');
  res.json({ budgets: data });
}));

app.get('/api/me', requireAuthentication, asyncRoute(async (req, res) => {
  const [profileResult, rolesResult] = await Promise.all([
    req.supabase.from('profiles')
      .select('id, nama, unit_id, peran')
      .eq('id', req.user.id)
      .maybeSingle(),
    req.supabase.from('user_roles')
      .select('role_code, unit_id')
      .eq('profile_id', req.user.id)
  ]);
  if (profileResult.error) return sendDatabaseError(res, profileResult.error);
  if (rolesResult.error) return sendDatabaseError(res, rolesResult.error);
  if (!profileResult.data) {
    return res.status(403).json({ error: 'Profil belum tersedia. Hubungi administrator.' });
  }

  const roleCodes = new Set(rolesResult.data.map((item) => item.role_code));
  if (!roleCodes.size && ['bendahara', 'admin'].includes(profileResult.data.peran)) {
    roleCodes.add(profileResult.data.peran);
  }
  res.json({
    profile: profileResult.data,
    roles: [...roleCodes],
    primaryRole: [...roleCodes].find((role) => role !== 'admin') || 'admin'
  });
}));

app.post('/api/budgets', requireAuthentication, requirePermission('budget.manage'),
  asyncRoute(async (req, res) => {
    const { unit_id, kategori_id, tahun, jumlah_anggaran, catatan } = req.body;
    const year = Number(tahun);
    const amount = Number(jumlah_anggaran);
    if (!unit_id || !kategori_id || !Number.isInteger(year) || year < 2000 || year > 2100) {
      return invalidRequest(res, 'Unit, kategori, dan tahun anggaran wajib valid.');
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return invalidRequest(res, 'Jumlah anggaran harus lebih besar dari nol.');
    }
    const { data, error } = await req.supabase
      .from('anggaran')
      .insert({
        unit_id: Number(unit_id),
        kategori_id: Number(kategori_id),
        tahun: year,
        jumlah_anggaran: amount,
        catatan: typeof catatan === 'string' ? catatan.trim() || null : null
      })
      .select('id, document_no')
      .single();
    if (error) return sendDatabaseError(res, error);
    res.status(201).json(data);
  }));

app.post('/api/realizations', requireAuthentication, requirePermission('budget.manage'),
  asyncRoute(async (req, res) => {
    const { anggaran_id, tanggal, uraian, jumlah, nomor_bukti } = req.body;
    const amount = Number(jumlah);
    if (!Number.isInteger(Number(anggaran_id)) || !tanggal ||
      typeof uraian !== 'string' || !uraian.trim()) {
      return invalidRequest(res, 'Alokasi, tanggal, dan uraian realisasi wajib diisi.');
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return invalidRequest(res, 'Jumlah realisasi harus lebih besar dari nol.');
    }
    const { data, error } = await req.supabase
      .from('realisasi')
      .insert({
        anggaran_id: Number(anggaran_id),
        tanggal,
        uraian: uraian.trim(),
        jumlah: amount,
        nomor_bukti: typeof nomor_bukti === 'string' ? nomor_bukti.trim() || null : null
      })
      .select('id, document_no')
      .single();
    if (error) return sendDatabaseError(res, error);
    res.status(201).json(data);
  }));

app.post('/api/budget-requests', requireAuthentication, asyncRoute(async (req, res) => {
  const { unit_id, program_id, fiscal_year, title, justification, items } = req.body;
  if (!Number.isInteger(Number(unit_id)) || !Number.isInteger(Number(fiscal_year)) ||
    typeof title !== 'string' || !title.trim() || !Array.isArray(items) || !items.length) {
    return invalidRequest(res, 'Lengkapi unit, tahun, judul, dan rincian RAB.');
  }
  const { data, error } = await req.supabase.rpc('aksara_create_budget_request', {
    p_unit_id: Number(unit_id),
    p_program_id: program_id ? Number(program_id) : null,
    p_fiscal_year: Number(fiscal_year),
    p_title: title.trim(),
    p_justification: typeof justification === 'string' ? justification.trim() || null : null,
    p_items: items
  });
  if (error) return sendDatabaseError(res, error);
  res.status(201).json({ id: data, status: 'draft' });
}));

app.post('/api/requests/:type/:id/submit', requireAuthentication, asyncRoute(async (req, res) => {
  const requestId = Number(req.params.id);
  if (!Number.isInteger(requestId) || requestId < 1) {
    return invalidRequest(res, 'ID pengajuan tidak valid.');
  }
  const { data, error } = await req.supabase.rpc('aksara_submit_financial_request', {
    p_subject_type: req.params.type,
    p_subject_id: requestId
  });
  if (error) return sendDatabaseError(res, error);
  res.json({ firstApprovalId: data });
}));

app.get('/api/approvals', requireAuthentication, asyncRoute(async (req, res) => {
  let query = req.supabase.from('approvals')
    .select('id, subject_type, subject_id, step_number, required_role, decision, amount_snapshot, decided_by, decided_at, note, created_at')
    .order('created_at', { ascending: false });
  if (req.query.status) query = query.eq('decision', req.query.status);
  const { data, error } = await query;
  if (error) return sendDatabaseError(res, error);
  res.json({ approvals: data });
}));

app.post('/api/approvals/:id/decision', requireAuthentication, asyncRoute(async (req, res) => {
  const approvalId = Number(req.params.id);
  const { decision, note } = req.body;
  if (!Number.isInteger(approvalId) || approvalId < 1 ||
    !['approved', 'rejected'].includes(decision) ||
    typeof note !== 'string' || !note.trim()) {
    return invalidRequest(res, 'ID, keputusan, dan catatan wajib valid.');
  }
  const { error } = await req.supabase.rpc('aksara_decide_financial_request', {
    p_approval_id: approvalId,
    p_decision: decision,
    p_note: note.trim()
  });
  if (error) return sendDatabaseError(res, error);
  res.status(204).end();
}));

app.get('/api/cash-accounts', requireAuthentication, requirePermission('finance.read'),
  asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase
      .from('cash_accounts')
      .select('id, code, name, account_kind, currency_code')
      .eq('active', true)
      .order('name');
    if (error) return sendDatabaseError(res, error);
    res.json({ cash_accounts: data });
  }));

app.get('/api/accounting/config', requireAuthentication, requirePermission('budget.manage'),
  asyncRoute(async (req, res) => {
    const [settings, mappings, accounts] = await Promise.all([
      req.supabase.from('accounting_policy_settings')
        .select('reimbursement_recognition, vendor_recognition').eq('id', 1).single(),
      req.supabase.from('transaction_account_mappings')
        .select('category_id, expense_account_id'),
      req.supabase.from('chart_of_accounts')
        .select('id, code, name').eq('account_type', 'expense').eq('active', true)
        .order('code')
    ]);
    const queryError = settings.error || mappings.error || accounts.error;
    if (queryError) return sendDatabaseError(res, queryError);
    res.json({
      settings: settings.data,
      mappings: mappings.data,
      expense_accounts: accounts.data
    });
  }));

app.post('/api/accounting/reimbursement-policy', requireAuthentication,
  requirePermission('accounting.policy.manage'), asyncRoute(async (req, res) => {
    const recognition = req.body.recognition;
    if (!['on_approval', 'on_payment'].includes(recognition)) {
      return invalidRequest(res, 'Pilih kebijakan pengakuan reimbursement yang telah disetujui organisasi.');
    }
    const { error } = await req.supabase.rpc('aksara_set_reimbursement_policy', {
      p_recognition: recognition
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.post('/api/accounting/vendor-policy', requireAuthentication,
  requirePermission('accounting.policy.manage'), asyncRoute(async (req, res) => {
    const recognition = req.body.recognition;
    if (!['on_approval', 'on_payment'].includes(recognition)) {
      return invalidRequest(res, 'Pilih kebijakan pengakuan vendor yang telah disetujui organisasi.');
    }
    const { error } = await req.supabase.rpc('aksara_set_vendor_policy', {
      p_recognition: recognition
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.post('/api/accounting/expense-mapping', requireAuthentication,
  requirePermission('budget.manage'), asyncRoute(async (req, res) => {
    const categoryId = Number(req.body.category_id);
    const accountId = Number(req.body.expense_account_id);
    if (!Number.isInteger(categoryId) || categoryId < 1 ||
      !Number.isInteger(accountId) || accountId < 1) {
      return invalidRequest(res, 'Kategori dan akun beban harus valid.');
    }
    const { error } = await req.supabase.rpc('aksara_set_expense_account_mapping', {
      p_category_id: categoryId,
      p_expense_account_id: accountId
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.get('/api/reimbursements', requireAuthentication, asyncRoute(async (req, res) => {
  const { data, error } = await req.supabase
    .from('reimbursements')
    .select('id, document_no, pemohon_id, unit_id, proker_id, anggaran_id, tanggal_pengeluaran, uraian, jumlah, nomor_bukti, catatan_pemohon, status, catatan_persetujuan, diputuskan_oleh, diputuskan_pada, dibayar_oleh, dibayar_pada, created_at, receipts(id, original_filename)')
    .order('created_at', { ascending: false });
  if (error) return sendDatabaseError(res, error);
  res.json({ reimbursements: data });
}));

app.post('/api/reimbursements', requireAuthentication, asyncRoute(async (req, res) => {
  const { proker_id, anggaran_id, tanggal_pengeluaran, uraian,
    nomor_bukti, catatan_pemohon, items, idempotency_key } = req.body;
  const amount = Number(req.body.jumlah);
  if (!Number.isInteger(Number(proker_id)) || !Number.isInteger(Number(anggaran_id)) ||
    !tanggal_pengeluaran || typeof uraian !== 'string' || !uraian.trim() ||
    !Number.isFinite(amount) || amount <= 0 || !Array.isArray(items) || !items.length) {
    return invalidRequest(res, 'Lengkapi rincian, Proker, alokasi, tanggal, uraian, dan nominal yang valid.');
  }
  const { data, error } = await req.supabase.rpc('aksara_create_reimbursement', {
    p_program_id: Number(proker_id),
    p_budget_id: Number(anggaran_id),
    p_expense_date: tanggal_pengeluaran,
    p_description: uraian.trim(),
    p_amount: amount,
    p_receipt_reference: typeof nomor_bukti === 'string' ? nomor_bukti.trim() || null : null,
    p_note: typeof catatan_pemohon === 'string' ? catatan_pemohon.trim() || null : null,
    p_items: items,
    p_idempotency_key: idempotency_key
  });
  if (error) return sendDatabaseError(res, error);
  res.status(201).json({ id: data, status: 'menunggu' });
}));

app.post('/api/reimbursements/:id/pay', requireAuthentication,
  requirePermission('payment.manage'), asyncRoute(async (req, res) => {
    const reimbursementId = Number(req.params.id);
    if (!Number.isInteger(reimbursementId) || reimbursementId < 1) {
      return invalidRequest(res, 'ID reimbursement tidak valid.');
    }
    const cashAccountId = Number(req.body.cash_account_id);
    if (!Number.isInteger(cashAccountId) || cashAccountId < 1) {
      return invalidRequest(res, 'Pilih rekening kas atau bank yang valid.');
    }
    const { error } = await req.supabase.rpc('mark_reimbursement_paid', {
      reimbursement_id: reimbursementId,
      p_cash_account_id: cashAccountId
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.get('/api/vendor-payments', requireAuthentication, asyncRoute(async (req, res) => {
  const { data, error } = await req.supabase.from('vendor_payments')
    .select('id, document_no, vendor_name, vendor_reference, unit_id, program_id, budget_id, amount, due_on, paid_on, status, description, created_by, created_at, cash_account_id, receipts(id, original_filename)')
    .order('created_at', { ascending: false });
  if (error) return sendDatabaseError(res, error);
  res.json({ vendor_payments: data });
}));

app.post('/api/vendor-payments', requireAuthentication, asyncRoute(async (req, res) => {
  const {
    vendor_name, vendor_reference, unit_id, program_id, budget_id, due_on, description
  } = req.body;
  const amount = Number(req.body.amount);
  if (typeof vendor_name !== 'string' || !vendor_name.trim() ||
    typeof description !== 'string' || !description.trim() ||
    !Number.isInteger(Number(unit_id)) || !Number.isInteger(Number(program_id)) ||
    !Number.isInteger(Number(budget_id)) || !Number.isFinite(amount) || amount <= 0 ||
    (due_on && !/^\d{4}-\d{2}-\d{2}$/.test(due_on))) {
    return invalidRequest(res, 'Lengkapi vendor, uraian, unit, program, anggaran, tanggal, dan nominal yang valid.');
  }
  const { data, error } = await req.supabase.rpc('aksara_create_vendor_payment', {
    p_vendor_name: vendor_name.trim(),
    p_vendor_reference: typeof vendor_reference === 'string'
      ? vendor_reference.trim() || null : null,
    p_unit_id: Number(unit_id),
    p_program_id: Number(program_id),
    p_budget_id: Number(budget_id),
    p_amount: amount,
    p_due_on: due_on || null,
    p_description: description.trim()
  });
  if (error) return sendDatabaseError(res, error);
  res.status(201).json({ id: data, status: 'submitted' });
}));

app.post('/api/vendor-payments/:id/pay', requireAuthentication,
  requirePermission('payment.manage'), asyncRoute(async (req, res) => {
    const paymentId = Number(req.params.id);
    const cashAccountId = Number(req.body.cash_account_id);
    if (!Number.isInteger(paymentId) || paymentId < 1 ||
      !Number.isInteger(cashAccountId) || cashAccountId < 1) {
      return invalidRequest(res, 'ID pembayaran dan rekening kas/bank harus valid.');
    }
    const { error } = await req.supabase.rpc('aksara_pay_vendor_payment', {
      p_vendor_payment_id: paymentId,
      p_cash_account_id: cashAccountId
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.get('/api/advances', requireAuthentication, asyncRoute(async (req, res) => {
  const { data, error } = await req.supabase.from('advances')
    .select('id, document_no, unit_id, program_id, cash_account_id, requested_by, amount, purpose, status, due_on, created_at')
    .order('created_at', { ascending: false });
  if (error) return sendDatabaseError(res, error);
  res.json({ advances: data });
}));

app.get('/api/advance-settlements', requireAuthentication, asyncRoute(async (req, res) => {
  const { data, error } = await req.supabase.from('advance_settlements')
    .select('id, document_no, advance_id, submitted_by, spent_amount, returned_amount, notes, status, verified_by, verified_at, verification_note, created_at, receipts(id, original_filename), advance_settlement_items(id, budget_id, description, quantity, unit_cost, amount)')
    .order('created_at', { ascending: false });
  if (error) return sendDatabaseError(res, error);
  res.json({ settlements: data });
}));

app.post('/api/advances', requireAuthentication, asyncRoute(async (req, res) => {
  const { unit_id, program_id, purpose, due_on } = req.body;
  const amount = Number(req.body.amount);
  if (!Number.isInteger(Number(unit_id)) || !Number.isInteger(Number(program_id)) ||
    typeof purpose !== 'string' || !purpose.trim() ||
    !Number.isFinite(amount) || amount <= 0 ||
    (due_on && !/^\d{4}-\d{2}-\d{2}$/.test(due_on))) {
    return invalidRequest(res, 'Lengkapi unit, program, nominal, tujuan, dan tenggat yang valid.');
  }
  const { data, error } = await req.supabase.rpc('aksara_create_advance', {
    p_unit_id: Number(unit_id),
    p_program_id: Number(program_id),
    p_amount: amount,
    p_purpose: purpose.trim(),
    p_due_on: due_on || null
  });
  if (error) return sendDatabaseError(res, error);
  res.status(201).json({ id: data, status: 'submitted' });
}));

app.post('/api/advances/:id/pay', requireAuthentication,
  requirePermission('payment.manage'), asyncRoute(async (req, res) => {
    const advanceId = Number(req.params.id);
    const cashAccountId = Number(req.body.cash_account_id);
    if (!Number.isInteger(advanceId) || advanceId < 1 ||
      !Number.isInteger(cashAccountId) || cashAccountId < 1) {
      return invalidRequest(res, 'ID uang muka dan rekening kas/bank harus valid.');
    }
    const { error } = await req.supabase.rpc('aksara_pay_advance', {
      p_advance_id: advanceId,
      p_cash_account_id: cashAccountId
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.post('/api/advances/:id/settlements', requireAuthentication, asyncRoute(async (req, res) => {
  const advanceId = Number(req.params.id);
  const { items, returned_amount, returned_cash_account_id, notes } = req.body;
  const returnedAmount = Number(returned_amount);
  if (!Number.isInteger(advanceId) || advanceId < 1 ||
    !Array.isArray(items) || !Number.isFinite(returnedAmount) || returnedAmount < 0 ||
    (returned_cash_account_id != null &&
      !Number.isInteger(Number(returned_cash_account_id)))) {
    return invalidRequest(res, 'Rincian dan nilai pengembalian uang muka tidak valid.');
  }
  const { data, error } = await req.supabase.rpc('aksara_submit_advance_settlement', {
    p_advance_id: advanceId,
    p_items: items,
    p_returned_amount: returnedAmount,
    p_returned_cash_account_id: returned_cash_account_id
      ? Number(returned_cash_account_id) : null,
    p_notes: typeof notes === 'string' ? notes.trim() || null : null
  });
  if (error) return sendDatabaseError(res, error);
  res.status(201).json({ id: data, status: 'submitted' });
}));

app.post('/api/advance-settlements/:id/decision', requireAuthentication,
  requirePermission('budget.manage'), asyncRoute(async (req, res) => {
    const settlementId = Number(req.params.id);
    const { decision, note } = req.body;
    if (!Number.isInteger(settlementId) || settlementId < 1 ||
      !['verified', 'rejected'].includes(decision) ||
      typeof note !== 'string' || !note.trim()) {
      return invalidRequest(res, 'ID, keputusan, dan catatan verifikasi wajib valid.');
    }
    const { error } = await req.supabase.rpc('aksara_verify_advance_settlement', {
      p_settlement_id: settlementId,
      p_decision: decision,
      p_note: note.trim()
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.post('/api/evidence/:subjectType/:subjectId', requireAuthentication,
  express.raw({
    type: ['application/pdf', 'image/jpeg', 'image/png'],
    limit: '10mb'
  }),
  asyncRoute(async (req, res) => {
    const subjectId = Number(req.params.subjectId);
    const contentType = (req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const extensions = {
      'application/pdf': 'pdf',
      'image/jpeg': 'jpg',
      'image/png': 'png'
    };
    if (!Number.isInteger(subjectId) || subjectId < 1 ||
      !extensions[contentType] || !Buffer.isBuffer(req.body) ||
      req.body.length < 1 || req.body.length > 10 * 1024 * 1024) {
      return invalidRequest(res, 'File bukti harus PDF/JPEG/PNG, berisi data, dan maksimum 10 MB.');
    }
    const signatures = {
      'application/pdf': req.body.subarray(0, 5).toString() === '%PDF-',
      'image/jpeg': req.body.length >= 3 &&
        req.body[0] === 0xff && req.body[1] === 0xd8 && req.body[2] === 0xff,
      'image/png': req.body.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      )
    };
    if (!signatures[contentType]) {
      return invalidRequest(res, 'Isi file tidak sesuai dengan tipe PDF/JPEG/PNG yang dikirim.');
    }
    const { data: canAttach, error: authorizationError } = await req.supabase.rpc(
      'aksara_can_attach_receipt',
      {
        p_subject_type: req.params.subjectType,
        p_subject_id: subjectId
      }
    );
    if (authorizationError) return sendDatabaseError(res, authorizationError);
    if (canAttach !== true) {
      return res.status(403).json({ error: 'Anda tidak dapat menambahkan bukti pada transaksi ini.' });
    }
    let originalFilename;
    try {
      originalFilename = decodeURIComponent(req.get('x-file-name') || 'bukti-transaksi');
    } catch (_error) {
      return invalidRequest(res, 'Nama file bukti tidak valid.');
    }
    originalFilename = originalFilename
      .replace(/\\/g, '/')
      .split('/')
      .pop()
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, 255);
    if (!originalFilename) return invalidRequest(res, 'Nama file bukti tidak valid.');
    const storagePath = `${req.user.id}/${req.params.subjectType}/${subjectId}/${crypto.randomUUID()}.${extensions[contentType]}`;
    const { error: uploadError } = await req.supabase.storage
      .from('financial-evidence')
      .upload(storagePath, req.body, { contentType, upsert: false });
    if (uploadError) return sendDatabaseError(res, uploadError);

    const { data: receiptId, error: registrationError } = await req.supabase.rpc(
      'aksara_register_receipt',
      {
        p_subject_type: req.params.subjectType,
        p_subject_id: subjectId,
        p_storage_path: storagePath,
        p_original_filename: originalFilename,
        p_content_type: contentType,
        p_file_size_bytes: req.body.length
      }
    );
    if (registrationError) {
      console.error('Evidence uploaded but metadata registration failed:', registrationError.code);
      return res.status(503).json({
        error: 'Bukti tersimpan secara privat tetapi belum tercatat pada transaksi. Hubungi Bendahara.'
      });
    }
    res.status(201).json({ receipt_id: receiptId, filename: originalFilename });
  }));

app.get('/api/evidence/:receiptId', requireAuthentication, asyncRoute(async (req, res) => {
  const receiptId = Number(req.params.receiptId);
  if (!Number.isInteger(receiptId) || receiptId < 1) {
    return invalidRequest(res, 'ID dokumen tidak valid.');
  }
  const { data: receipt, error: metadataError } = await req.supabase.from('receipts')
    .select('storage_bucket, storage_path, original_filename, content_type')
    .eq('id', receiptId)
    .single();
  if (metadataError) return sendDatabaseError(res, metadataError);
  const { data: file, error: downloadError } = await req.supabase.storage
    .from(receipt.storage_bucket)
    .download(receipt.storage_path);
  if (downloadError) return sendDatabaseError(res, downloadError);
  const filename = encodeURIComponent(receipt.original_filename);
  res.set({
    'Content-Type': receipt.content_type || 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
    'Cache-Control': 'private, no-store'
  });
  res.send(Buffer.from(await file.arrayBuffer()));
}));

app.get('/api/transparency', asyncRoute(async (req, res) => {
  const from = req.query.from || null;
  const to = req.query.to || null;
  if ((from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) ||
    (to && !/^\d{4}-\d{2}-\d{2}$/.test(to))) {
    return invalidRequest(res, 'Rentang tanggal transparansi tidak valid.');
  }
  const [summaryResult, pendingResult, dashboardResult] = await Promise.all([
    publicClient.rpc('aksara_public_financial_summary', { p_from: from, p_to: to }),
    publicClient.rpc('aksara_public_pending_inputs', { p_from: from, p_to: to }),
    publicClient.rpc('aksara_public_dashboard')
  ]);
  if (summaryResult.error) return sendDatabaseError(res, summaryResult.error);
  if (pendingResult.error) return sendDatabaseError(res, pendingResult.error);
  if (dashboardResult.error) return sendDatabaseError(res, dashboardResult.error);
  const budgets = Array.isArray(dashboardResult.data) ? dashboardResult.data : [];
  const realizations = budgets
    .flatMap((budget) => Array.isArray(budget.realisasi) ? budget.realisasi : [])
    .filter((realization) =>
      (!from || realization.tanggal >= from) && (!to || realization.tanggal <= to)
    );
  const realizationTotal = realizations.reduce(
    (total, realization) => total + Number(realization.jumlah),
    0
  );
  res.set('Cache-Control', 'no-store');
  res.json({
    summary: {
      ...summaryResult.data,
      pending_inputs: pendingResult.data,
      recorded_realization_total: realizationTotal,
      recorded_realization_count: realizations.length
    }
  });
}));

app.get('/api/lpj/published', asyncRoute(async (_req, res) => {
  const { data, error } = await publicClient.rpc('aksara_public_published_lpj');
  if (error) return sendDatabaseError(res, error);
  res.set('Cache-Control', 'no-store');
  res.json({ reports: data });
}));

app.get('/api/lpj/preview', requireAuthentication,
  requirePermission('reports.manage'), asyncRoute(async (req, res) => {
    const programId = Number(req.query.program_id);
    const fiscalYear = Number(req.query.fiscal_year);
    if (!Number.isInteger(programId) || programId < 1 ||
      !Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) {
      return invalidRequest(res, 'Program kerja dan tahun fiskal harus valid.');
    }
    const { data, error } = await req.supabase.rpc('aksara_preview_lpj', {
      p_program_id: programId,
      p_fiscal_year: fiscalYear
    });
    if (error) return sendDatabaseError(res, error);
    res.set('Cache-Control', 'private, no-store');
    res.json({ snapshot: data });
  }));

app.patch('/api/programs/:id/reporting-details', requireAuthentication,
  requirePermission('reports.manage'), asyncRoute(async (req, res) => {
    const programId = Number(req.params.id);
    const { responsible_name, period_start, period_end, activity_date } = req.body;
    const isDate = (value) => typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if (!Number.isInteger(programId) || programId < 1 ||
      typeof responsible_name !== 'string' || !responsible_name.trim() ||
      !isDate(period_start) || !isDate(period_end) || !isDate(activity_date) ||
      period_start > period_end || activity_date < period_start || activity_date > period_end) {
      return invalidRequest(res, 'Lengkapi penanggung jawab, periode, dan tanggal kegiatan yang valid.');
    }
    const { error } = await req.supabase.rpc('aksara_set_program_reporting_details', {
      p_program_id: programId,
      p_responsible_name: responsible_name.trim(),
      p_period_start: period_start,
      p_period_end: period_end,
      p_activity_date: activity_date
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.post('/api/lpj/publish', requireAuthentication,
  requirePermission('reports.manage'), asyncRoute(async (req, res) => {
    const programId = Number(req.body.program_id);
    const fiscalYear = Number(req.body.fiscal_year);
    const { summary, publication_note } = req.body;
    if (!Number.isInteger(programId) || programId < 1 ||
      !Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100 ||
      typeof summary !== 'string' || !summary.trim()) {
      return invalidRequest(res, 'Program, tahun, dan catatan LPJ wajib valid.');
    }
    const { data, error } = await req.supabase.rpc('aksara_publish_lpj', {
      p_program_id: programId,
      p_fiscal_year: fiscalYear,
      p_summary: summary.trim(),
      p_publication_note: typeof publication_note === 'string'
        ? publication_note.trim() || null : null
    });
    if (error) return sendDatabaseError(res, error);
    res.status(201).json({ report_id: data });
  }));

app.get('/api/audit-logs', requireAuthentication,
  requirePermission('reports.manage'), asyncRoute(async (req, res) => {
    const { data, error } = await req.supabase.from('audit_logs')
      .select('id, actor_id, action, entity_type, entity_id, before_data, after_data, occurred_at')
      .order('occurred_at', { ascending: false })
      .limit(500);
    if (error) return sendDatabaseError(res, error);
    res.set('Cache-Control', 'private, no-store');
    res.json({ audit_logs: data });
  }));

function csvCell(value) {
  const text = value == null ? '' : String(value);
  const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

app.get('/api/exports/transactions.csv', requireAuthentication,
  requirePermission('reports.manage'), asyncRoute(async (req, res) => {
    const from = req.query.from;
    const to = req.query.to;
    if ((from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) ||
      (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) ||
      (from && to && to < from)) {
      return invalidRequest(res, 'Filter periode ekspor tidak valid.');
    }
    let query = req.supabase.from('general_ledger')
      .select('journal_no, transaction_date, reference_type, reference_id, reference_event, account_code, account_name, line_description, debit, credit')
      .order('transaction_date', { ascending: true })
      .order('journal_no', { ascending: true })
      .limit(10000);
    if (from) query = query.gte('transaction_date', from);
    if (to) query = query.lte('transaction_date', to);
    const { data, error } = await query;
    if (error) return sendDatabaseError(res, error);
    const columns = [
      'journal_no', 'transaction_date', 'reference_type', 'reference_id',
      'reference_event', 'account_code', 'account_name', 'description',
      'debit', 'credit'
    ];
    const csv = [
      columns.join(','),
      ...data.map((row) => [
        row.journal_no, row.transaction_date, row.reference_type,
        row.reference_id, row.reference_event, row.account_code,
        row.account_name, row.line_description, row.debit, row.credit
      ].map(csvCell).join(','))
    ].join('\r\n');
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="aksara-transactions.csv"',
      'Cache-Control': 'private, no-store'
    });
    res.send(`\uFEFF${csv}`);
  }));

app.get('/api/exports/transactions.xlsx', requireAuthentication,
  requirePermission('reports.manage'), asyncRoute(async (req, res) => {
    const from = req.query.from;
    const to = req.query.to;
    if ((from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) ||
      (to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) ||
      (from && to && to < from)) {
      return invalidRequest(res, 'Filter periode ekspor tidak valid.');
    }

    let query = req.supabase.from('general_ledger')
      .select('journal_no, transaction_date, reference_type, reference_id, reference_event, account_code, account_name, line_description, debit, credit')
      .order('transaction_date', { ascending: true })
      .order('journal_no', { ascending: true })
      .limit(10000);
    if (from) query = query.gte('transaction_date', from);
    if (to) query = query.lte('transaction_date', to);
    const { data, error } = await query;
    if (error) return sendDatabaseError(res, error);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AKSARA';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Transaksi');
    sheet.columns = [
      { header: 'Nomor jurnal', key: 'journal_no', width: 20 },
      { header: 'Tanggal', key: 'transaction_date', width: 14 },
      { header: 'Jenis referensi', key: 'reference_type', width: 22 },
      { header: 'ID referensi', key: 'reference_id', width: 16 },
      { header: 'Tahap referensi', key: 'reference_event', width: 20 },
      { header: 'Kode akun', key: 'account_code', width: 14 },
      { header: 'Nama akun', key: 'account_name', width: 30 },
      { header: 'Keterangan', key: 'line_description', width: 48 },
      { header: 'Debit', key: 'debit', width: 18, style: { numFmt: '#,##0.00' } },
      { header: 'Kredit', key: 'credit', width: 18, style: { numFmt: '#,##0.00' } }
    ];
    sheet.addRows(data.map((row) => ({
      journal_no: row.journal_no,
      transaction_date: row.transaction_date,
      reference_type: row.reference_type,
      reference_id: row.reference_id,
      reference_event: row.reference_event,
      account_code: row.account_code,
      account_name: row.account_name,
      line_description: row.line_description,
      debit: Number(row.debit),
      credit: Number(row.credit)
    })));
    sheet.autoFilter = { from: 'A1', to: 'J1' };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF713B52' }
    };

    const buffer = await workbook.xlsx.writeBuffer();
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="aksara-transactions.xlsx"',
      'Cache-Control': 'private, no-store'
    });
    res.send(Buffer.from(buffer));
  }));

app.get('/api/reports/:report', requireAuthentication,
  requirePermission('finance.read'), asyncRoute(async (req, res) => {
    const reportViews = new Set([
      'general_ledger',
      'trial_balance',
      'activity_statement',
      'financial_position',
      'cash_bank_summary',
      'budget_execution'
    ]);
    if (!reportViews.has(req.params.report)) {
      return res.status(404).json({ error: 'Laporan tidak ditemukan.' });
    }
    let query = req.supabase.from(req.params.report).select('*').limit(2000);
    if (req.query.period_id && req.params.report !== 'budget_execution' &&
      req.params.report !== 'cash_bank_summary') {
      query = query.eq('period_id', req.query.period_id);
    }
    if (req.query.year && req.params.report === 'budget_execution') {
      query = query.eq('tahun', req.query.year);
    }
    if (req.query.account_id && req.params.report === 'general_ledger') {
      query = query.eq('account_id', req.query.account_id);
    }
    const { data, error } = await query;
    if (error) return sendDatabaseError(res, error);
    res.json({ rows: data });
  }));

app.post('/api/journals', requireAuthentication,
  requirePermission('accounting.journal.create'), asyncRoute(async (req, res) => {
    const { period_id, transaction_date, description, reference_type,
      reference_id, reference_event, lines, idempotency_key } = req.body;
    if (!Number.isInteger(Number(period_id)) || !transaction_date ||
      typeof description !== 'string' || !description.trim() ||
      typeof reference_type !== 'string' || !Number.isInteger(Number(reference_id)) ||
      !Array.isArray(lines) || lines.length < 2) {
      return invalidRequest(res, 'Lengkapi periode, tanggal, keterangan, referensi, dan minimal dua baris jurnal.');
    }
    const { data, error } = await req.supabase.rpc('aksara_create_journal_entry', {
      p_period_id: Number(period_id),
      p_transaction_date: transaction_date,
      p_description: description.trim(),
      p_reference_type: reference_type,
      p_reference_id: Number(reference_id),
      p_lines: lines,
      p_idempotency_key: idempotency_key || null,
      p_reference_event: reference_event || 'primary'
    });
    if (error) return sendDatabaseError(res, error);
    res.status(201).json({ id: data });
  }));

app.post('/api/journals/:id/post', requireAuthentication,
  requirePermission('accounting.journal.post'), asyncRoute(async (req, res) => {
    const journalId = Number(req.params.id);
    if (!Number.isInteger(journalId) || journalId < 1) {
      return invalidRequest(res, 'ID jurnal tidak valid.');
    }
    const { error } = await req.supabase.rpc('aksara_post_journal_entry', {
      p_journal_entry_id: journalId
    });
    if (error) return sendDatabaseError(res, error);
    res.status(204).end();
  }));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint API tidak ditemukan.' }));
app.use(express.static(frontendPath));
app.get('*', (_req, res) => res.sendFile(path.join(frontendPath, 'index.html')));

app.use((error, _req, res, _next) => {
  console.error(error);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Terjadi kesalahan server.' });
});

if (process.env.VERCEL) { module.exports = app; } else app.listen(port, () => {
  console.log(`AKSARA berjalan di http://localhost:${port}`);
});
