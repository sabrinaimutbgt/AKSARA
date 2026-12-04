const state = {
  budgets: [],
  units: [],
  memberUnitIds: [],
  categories: [],
  profiles: [],
  accessProfiles: [],
  roles: [],
  programs: [],
  reimbursements: [],  reimbursementsError: '',
  vendorPayments: [],
  advances: [],
  advanceSettlements: [],
  cashAccounts: [],
  accountingConfig: null,
  publishedLpj: [],
  publishedLpjError: '',
  lpjPreview: null,
  auditLogs: [],
  approvals: [],
  profile: null,
  publicMode: true,
  publicDashboardError: ''
};

const supabaseConfig = window.SUPABASE_CONFIG;

const supabaseRestUrl =
  `${supabaseConfig.url.replace(/\/$/, '')}/rest/v1`;

const supabaseAuthUrl =
  `${supabaseConfig.url.replace(/\/$/, '')}/auth/v1`;

let authSession = JSON.parse(
  localStorage.getItem('aksara-auth-session') || 'null'
);

let authMode = 'signin';

let selectedYear = String(new Date().getFullYear());

const currency = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0
});

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});

let toastTimer;

const elements = {
  today: document.querySelector('#today-label'),
  totalBudget: document.querySelector('#total-budget'),
  totalRealized: document.querySelector('#total-realized'),
  totalRemaining: document.querySelector('#total-remaining'),
  absorption: document.querySelector('#absorption-rate'),
  budgetCount: document.querySelector('#budget-count'),
  realizationCount: document.querySelector('#realization-count'),
  categoryChart: document.querySelector('#category-chart'),
  allocationRows: document.querySelector('#allocation-rows'),
  activityRows: document.querySelector('#activity-rows'),
  allocationSummary: document.querySelector('#allocation-summary'),
  activitySummary: document.querySelector('#activity-summary'),
  realizationButton: document.querySelector('#open-realization-modal'),
  realizationBudget: document.querySelector('#realization-budget'),
  allocationBalance: document.querySelector('#allocation-balance'),
  yearFilter: document.querySelector('#year-filter'),
  toast: document.querySelector('#toast')
};


/* =========================================================
   UTILITIES
========================================================= */

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function renderEvidence(receipts = []) {
  if (!receipts.length) return '';
  return `<span class="evidence-list">${receipts.map((receipt) =>
    `<button class="text-link" type="button" data-download-evidence="${receipt.id}">${escapeHtml(receipt.original_filename)}</button>`
  ).join('')}</span>`;
}

function renderLpjSnapshot(snapshot) {
  const rows = snapshot.transactions || [];
  return `
    <h3>${escapeHtml(snapshot.program?.name || 'Program kerja')} · ${escapeHtml(snapshot.program?.fiscal_year || '')}</h3>
    <p>${escapeHtml(snapshot.program?.unit || '')} · Penanggung jawab: ${snapshot.program?.responsible_name ? escapeHtml(snapshot.program.responsible_name) : 'Tidak dipublikasikan'}</p>
    <p>Periode: ${escapeHtml(snapshot.program?.period_start || '-')}&ndash;${escapeHtml(snapshot.program?.period_end || '-')} · Tanggal kegiatan: ${escapeHtml(snapshot.program?.activity_date || '-')}</p>
    <div class="lpj-totals">
      <span>Anggaran disetujui <strong>${amount(snapshot.budget?.approved_amount)}</strong></span>
      <span>Realisasi terverifikasi <strong>${amount(snapshot.totals?.expenses)}</strong></span>
      <span>Sisa/selisih pagu <strong>${amount(snapshot.totals?.budget_variance)}</strong></span>
      <span>Uang muka dikembalikan <strong>${amount(snapshot.totals?.advance_returned)}</strong></span>
    </div>
    <h3>RAB yang disetujui</h3>
    <div class="table-wrap">
      <table class="allocation-table">
        <thead><tr><th>Nomor RAB</th><th>Kategori</th><th>Rincian kebutuhan</th><th>Pagu disetujui</th></tr></thead>
        <tbody>${(snapshot.budget?.rab_items || []).length ? snapshot.budget.rab_items.map((item) => `
          <tr>
            <td>${escapeHtml(item.budget_request_no)}</td>
            <td>${escapeHtml(item.category || '')}</td>
            <td><ul>${(item.items || []).map((detail) =>
              `<li>${escapeHtml(detail.description)} — ${escapeHtml(detail.quantity)} × ${amount(detail.unit_cost)} = ${amount(detail.requested_amount)}</li>`
            ).join('') || '<li>Rincian internal tidak ditampilkan dalam publikasi.</li>'}</ul></td>
            <td>${amount(item.approved_amount)}</td>
          </tr>
        `).join('') : '<tr><td class="empty-cell" colspan="4">Rincian RAB yang terhubung belum tersedia.</td></tr>'}</tbody>
      </table>
    </div>
    <div class="table-wrap">
      <table class="allocation-table">
        <thead><tr><th>Tanggal</th><th>Jenis</th><th>Kategori</th><th>Dokumen</th><th>Uraian</th><th>Nominal</th><th>Bukti</th></tr></thead>
        <tbody>${rows.length ? rows.map((row) => `
          <tr>
            <td>${escapeHtml(row.date || '')}</td>
            <td>${escapeHtml(row.type)}</td>
            <td>${escapeHtml(row.category || '')}</td>
            <td>${escapeHtml(row.document_no)}</td>
            <td>${escapeHtml(row.description || 'Rincian internal tidak dipublikasikan')}</td>
            <td>${amount(row.amount)}</td>
            <td>${row.evidence_available ? 'Tersedia' : 'Tidak tercatat'}</td>
          </tr>
        `).join('') : '<tr><td class="empty-cell" colspan="7">Belum ada transaksi terverifikasi pada periode ini.</td></tr>'}</tbody>
      </table>
    </div>
    <p><strong>Pencairan uang muka:</strong> ${(snapshot.funding?.sources || []).map((source) =>
      `${escapeHtml(source.document_no)} (${escapeHtml(source.date)}) ${amount(source.amount)}`
    ).join(' · ') || 'Belum ada pencairan terposting'}</p>
  `;
}

function renderPublishedLpj() {
  const reports = document.querySelector('#published-lpj-list');
  if (!reports) return;
  if (state.publishedLpjError) {
    reports.innerHTML = '<p class="empty-state">Arsip LPJ belum dapat dimuat: ' + escapeHtml(state.publishedLpjError) + '</p>';
    return;
  }
  reports.innerHTML = state.publishedLpj.length
    ? state.publishedLpj.map((report) => `
        <article class="reimburse-card lpj-card">
          <div>
            <strong>${escapeHtml(report.program_name)} · ${escapeHtml(report.fiscal_year)}</strong>
            <span>${escapeHtml(report.unit_name)} · ${escapeHtml(report.document_no)} · v${report.version_number}</span>
            <small>Diterbitkan ${dateFormat.format(new Date(report.published_at))}</small>
            <small>Realisasi ${amount(report.snapshot?.totals?.expenses)} · Sisa pagu ${amount(report.snapshot?.totals?.budget_variance)}</small>
          </div>
          <div class="reimburse-actions">
            <button class="button button-outline" type="button" data-print-lpj="${report.report_id}">Cetak / PDF</button>
            ${isFinanceRole() ? `<button class="button button-quiet" type="button" data-preview-revision="${report.snapshot?.program?.id}" data-year="${report.fiscal_year}">Buat revisi</button>` : ''}
          </div>
        </article>
      `).join('')
    : '<p class="empty-state">Belum ada LPJ yang diterbitkan.</p>';
}

function renderAuditLogs() {
  const container = document.querySelector('#audit-log-list');
  if (!container) return;
  container.innerHTML = state.auditLogs.length
    ? state.auditLogs.map((entry) => `
        <details class="audit-entry">
          <summary>
            <strong>${escapeHtml(entry.action)}</strong>
            <span>${escapeHtml(entry.entity_type)} #${escapeHtml(entry.entity_id || '')}</span>
            <time>${escapeHtml(entry.occurred_at)}</time>
          </summary>
          <small>Aktor: ${escapeHtml(entry.actor_id || 'Sistem')}</small>
          <pre>${escapeHtml(JSON.stringify({
            before: entry.before_data,
            after: entry.after_data
          }, null, 2))}</pre>
        </details>
      `).join('')
    : '<p class="empty-state">Pilih “Muat audit” untuk melihat catatan tindakan.</p>';
}

function safeColor(value) {
  return /^#[\da-f]{6}$/i.test(value || '')
    ? value
    : '#c94e79';
}

function amount(value) {
  return currency.format(Number(value) || 0);
}

function getRealized(budget) {
  return (budget.realisasi || []).reduce(
    (sum, item) => sum + Number(item.jumlah),
    0
  );
}

function getRemaining(budget) {
  return Math.max(
    0,
    Number(budget.jumlah_anggaran) - getRealized(budget)
  );
}

function getVisibleBudgets() {
  return selectedYear === 'all'
    ? state.budgets
    : state.budgets.filter(
        (budget) => String(budget.tahun) === selectedYear
      );
}

function getRealizations() {
  return getVisibleBudgets()
    .flatMap((budget) =>
      (budget.realisasi || []).map((item) => ({
        ...item,
        budget
      }))
    )
    .sort(
      (first, second) =>
        new Date(second.tanggal) - new Date(first.tanggal)
    );
}


/* =========================================================
   SUPABASE REST
========================================================= */

async function supabaseRequest(
  table,
  {
    method = 'GET',
    query = {},
    body,
    prefer
  } = {}
) {
  const params = new URLSearchParams(query);

  const url =
    `${supabaseRestUrl}/${table}` +
    `${params.size ? `?${params}` : ''}`;

  const headers = {
    apikey: supabaseConfig.anonKey,
    Authorization:
      `Bearer ${authSession?.access_token || supabaseConfig.anonKey}`
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (prefer) {
    headers.Prefer = prefer;
  }

  const response = await fetch(url, {
    method,
    headers,
    body:
      body === undefined
        ? undefined
        : JSON.stringify(body)
  });

  if (response.status === 204) {
    return null;
  }

  const result = await response
    .json()
    .catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      result.message ||
      result.error_description ||
      result.error ||
      'Permintaan Supabase gagal.'
    );
  }

  return result;
}


/* =========================================================
   AUTH
========================================================= */

async function supabaseAuthRequest(endpoint, payload) {
  const response = await fetch(
    `${supabaseAuthUrl}/${endpoint}`,
    {
      method: 'POST',
      headers: {
        apikey: supabaseConfig.anonKey,
        Authorization:
          `Bearer ${supabaseConfig.anonKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }
  );

  const result = await response
    .json()
    .catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      result.msg ||
      result.message ||
      result.error_description ||
      result.error ||
      'Autentikasi Supabase gagal.'
    );
  }

  return result;
}

async function apiRequest(endpoint, { method = 'GET', body } = {}) {
  const headers = {};
  if (authSession?.access_token) {
    headers.Authorization = `Bearer ${authSession.access_token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(endpoint, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const result = response.status === 204
    ? null
    : await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result?.error || 'Permintaan AKSARA gagal.');
  }
  return result;
}

async function uploadEvidence(subjectType, subjectId, file) {
  if (!authSession?.access_token) {
    throw new Error('Masuk terlebih dahulu untuk mengunggah bukti.');
  }
  const response = await fetch(
    `/api/evidence/${encodeURIComponent(subjectType)}/${encodeURIComponent(subjectId)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `******`,
        'Content-Type': file.type,
        'X-File-Name': encodeURIComponent(file.name)
      },
      body: file
    }
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || 'Unggah bukti gagal.');
  }
  return result;
}

async function downloadEvidence(receiptId) {
  if (!authSession?.access_token) {
    throw new Error('Masuk terlebih dahulu untuk mengunduh bukti.');
  }
  const response = await fetch(`/api/evidence/${encodeURIComponent(receiptId)}`, {
    headers: { Authorization: `******` }
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.error || 'Unduhan bukti gagal.');
  }
  const blobUrl = URL.createObjectURL(await response.blob());
  const download = document.createElement('a');
  download.href = blobUrl;
  const disposition = response.headers.get('content-disposition') || '';
  const filename = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  download.download = filename ? decodeURIComponent(filename) : 'bukti-transaksi';
  download.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

function saveAuthSession(session) {
  authSession = session;

  if (session) {
    localStorage.setItem(
      'aksara-auth-session',
      JSON.stringify(session)
    );
  } else {
    localStorage.removeItem('aksara-auth-session');
  }
}

async function getCurrentUser() {
  if (!authSession?.access_token) {
    return null;
  }

  const response = await fetch(
    `${supabaseAuthUrl}/user`,
    {
      headers: {
        apikey: supabaseConfig.anonKey,
        Authorization:
          `Bearer ${authSession.access_token}`
      }
    }
  );

  if (response.ok) {
    return response.json();
  }

  if (!authSession.refresh_token) {
    saveAuthSession(null);
    throw new Error('Sesi telah berakhir. Silakan masuk kembali.');
  }

  let refreshed;
  try {
    refreshed = await supabaseAuthRequest(
      'token?grant_type=refresh_token',
      {
        refresh_token: authSession.refresh_token
      }
    );
  } catch (error) {
    saveAuthSession(null);
    throw new Error(`Sesi telah berakhir. Silakan masuk kembali. ${error.message}`);
  }

  saveAuthSession(refreshed);

  return refreshed.user;
}


/* =========================================================
   LOAD DATA
========================================================= */

async function loadData() {
  await refreshSupabaseHealth();
  const user = await getCurrentUser();

  // Ambil data divisi dan kategori secara terpisah
  const options = await apiRequest('/api/options');

  state.units = Array.isArray(options?.units)
    ? options.units
    : [];

  state.categories = Array.isArray(options?.categories)
    ? options.categories
    : [];

  // Ambil data lainnya
  state.publicDashboardError = '';
  const budgetDataPromise = user
    ? supabaseRequest('anggaran', {
      query: {
        select:
          'id,unit_id,tahun,jumlah_anggaran,catatan,created_at,' +
          'unit_organisasi(id,nama),' +
          'kategori_anggaran(id,nama,warna),' +
          'realisasi(id,tanggal,uraian,jumlah,nomor_bukti)',
        order: 'tahun.desc,created_at.desc'
      }
    })
    : apiRequest('/api/dashboard').then((response) => {
      if (!Array.isArray(response?.budgets)) {
        throw new Error('Data dashboard publik tidak valid.');
      }
      return response.budgets;
    }).catch((error) => {
      state.publicDashboardError = error.message;
      return [];
    });

  const [
    budgets,
    profile,
    userRoles,
    unitMemberships
  ] = await Promise.all([
    budgetDataPromise,

    user
      ? supabaseRequest('profiles', {
          query: {
            select: 'id,nama,unit_id,peran',
            id: `eq.${user.id}`,
            limit: '1'
          }
        })
      : Promise.resolve([]),

    user
      ? supabaseRequest('user_roles', {
          query: {
            select: 'role_code,unit_id',
            profile_id: `eq.${user.id}`
          }
        })
      : Promise.resolve([]),

    user
      ? supabaseRequest('unit_members', {
          query: {
            select: 'unit_id,is_primary,active',
            profile_id: `eq.${user.id}`,
            active: 'eq.true',
            order: 'is_primary.desc,joined_at.asc'
          }
        })
      : Promise.resolve([])
  ]);

  state.publicMode = !user;
  state.memberUnitIds = [];

  state.budgets = budgets || [];

  if (user) {
    if (!profile?.length) {
      throw new Error('Profil AKSARA belum tersedia. Hubungi administrator.');
    }

    const activeMemberships = (unitMemberships || []).filter((membership) => membership.active);
    const profileUnitId = Number(profile[0].unit_id);
    const primaryMembership = activeMemberships.find((membership) => membership.is_primary) || activeMemberships[0];
    const primaryUnitId = Number(primaryMembership?.unit_id);
    const resolvedUnitId = Number.isInteger(profileUnitId) && profileUnitId > 0
      ? profileUnitId
      : Number.isInteger(primaryUnitId) && primaryUnitId > 0
        ? primaryUnitId
        : null;
    state.memberUnitIds = [...new Set([
      ...activeMemberships.map((membership) => Number(membership.unit_id)),
      ...(Number.isInteger(profileUnitId) && profileUnitId > 0 ? [profileUnitId] : [])
    ].filter((unitId) => Number.isInteger(unitId) && unitId > 0))];

    state.roles = [...new Set(
      (userRoles || []).map((assignment) => assignment.role_code)
    )];
    if (!state.roles.length && ['bendahara', 'admin'].includes(profile[0].peran)) {
      state.roles = [profile[0].peran];
    }
    if (!state.roles.length && ['anggota', 'fungsionaris'].includes(profile[0].peran)) {
      state.roles = [profile[0].peran];
    }

    state.profile = {
      ...profile[0],
      unit_id: resolvedUnitId,
      id: user.id,
      nama: profile[0].nama || user.email || 'Pengguna AKSARA',
      roles: state.roles
    };

    state.profiles = [state.profile];
    state.accessProfiles = state.roles.includes('admin')
      ? await supabaseRequest('profiles', {
        query: {
          select: 'id,nama,unit_id,peran',
          order: 'nama.asc'
        }
      })
      : [];
    const approvalRole = state.roles.find((role) =>
      ['ketua_bendahara', 'ketua_organisasi'].includes(role)
    );
    const portalContext = document.querySelector('#portal-context');
    if (portalContext) {
      portalContext.textContent = isFinanceRole() || approvalRole
        ? `Portal Bendahara${approvalRole ? ` · Inbox ${approvalRole === 'ketua_bendahara' ? 'Ketua Bendahara' : 'Ketua Organisasi'}` : ''}`
        : isMemberRole()
          ? state.profile.unit_id
            ? 'Portal Anggota'
            : 'Portal Anggota · Divisi belum ditetapkan'
          : 'Admin Sistem';
    }

    document.body.dataset.auth = 'authenticated';

    const profileName =
      document.querySelector('#profile-name');

    const profileRole =
      document.querySelector('#profile-role');

    if (profileName) {
      profileName.textContent = state.profile.nama;
    }

    if (profileRole) {
      profileRole.textContent = state.roles
        .map((role) => ({
          anggota: 'Anggota',
          fungsionaris: 'Anggota',
          bendahara: 'Bendahara',
          ketua_bendahara: 'Ketua Bendahara',
          ketua_organisasi: 'Ketua Organisasi',
          admin: 'Admin Sistem'
        })[role] || role)
        .join(', ') || 'Tanpa peran operasional';
    }

  } else {

    state.roles = [];
    state.programs = [];
    state.reimbursements = [];
    state.vendorPayments = [];
    state.advances = [];
    state.advanceSettlements = [];
    state.approvals = [];
    state.profile = {
      nama: 'Mode publik',
      unit_id: null,
      peran: 'publik'
    };

    state.profiles = [];
    state.accessProfiles = [];
    const portalContext = document.querySelector('#portal-context');
    if (portalContext) portalContext.textContent = 'Portal publik';

    document.body.dataset.auth = 'public';

    const profileName =
      document.querySelector('#profile-name');

    const profileRole =
      document.querySelector('#profile-role');

    if (profileName) {
      profileName.textContent = 'Mode publik';
    }

    if (profileRole) {
      profileRole.textContent =
        'Login tidak aktif';
    }
  }

  const logoutButton =
    document.querySelector('#logout-button');

  const loginButton =
    document.querySelector('#login-button');

  const budgetButton =
    document.querySelector('#open-budget-modal');

  const budgetBottomButton =
    document.querySelector('#open-budget-modal-bottom');

  if (logoutButton) {
    logoutButton.hidden = !user;
  }

  if (loginButton) {
    loginButton.hidden = Boolean(user);
  }

  document.querySelectorAll('.main-nav [data-view="programs"], .main-nav [data-view="reimburse"]')
    .forEach((item) => { item.hidden = !user; });

  const programsSection = document.querySelector('#programs-section');
  const reimburseSection = document.querySelector('#reimburse-section');
  const vendorPaymentSection = document.querySelector('#vendor-payment-section');
  const advanceSection = document.querySelector('#advance-section');
  const reimburseForm = document.querySelector('#reimburse-form');
  if (programsSection) programsSection.hidden = !user;
  if (reimburseSection) reimburseSection.hidden = !user;
  if (vendorPaymentSection) vendorPaymentSection.hidden = !user;
  if (advanceSection) advanceSection.hidden = !user;
  if (reimburseForm) {
    reimburseForm.hidden =
      !isMemberRole() || !state.profile?.unit_id;
  }

  if (user) {
    const [
      programs,
      reimbursementsResponse,
      vendorPaymentsResponse,
      advancesResponse,
      advanceSettlementsResponse,
      approvalsResponse,
      cashAccountsResponse,
      accountingConfigResponse,
      reportingDetailsResponse
    ] = await Promise.all([
      supabaseRequest('program_kerja', {
        query: {
          select: 'id,nama,unit_id,aktif,unit_organisasi(nama)',
          order: 'nama.asc'
        }
      }),
      (async () => { try { const response = await apiRequest('/api/reimbursements'); state.reimbursementsError = ''; return response; } catch (error) { state.reimbursementsError = `Pengajuan reimbursement belum dapat dimuat: ${error.message}`; return null; } })(),
      apiRequest('/api/vendor-payments'),
      apiRequest('/api/advances'),
      apiRequest('/api/advance-settlements'),
      apiRequest('/api/approvals?status=pending'),
      isFinanceRole()
        ? apiRequest('/api/cash-accounts')
        : Promise.resolve({ cash_accounts: [] }),
      isFinanceRole()
        ? apiRequest('/api/accounting/config')
        : Promise.resolve(null),
      isFinanceRole()
        ? supabaseRequest('program_reporting_details', {
          query: {
            select: 'program_id,responsible_name,period_start,period_end,activity_date'
          }
        })
        : Promise.resolve([])
    ]);
    const reportingDetailsByProgram = new Map(
      (reportingDetailsResponse || []).map((details) => [Number(details.program_id), details])
    );
    state.programs = (programs || []).map((program) => ({
      ...program,
      ...(reportingDetailsByProgram.get(Number(program.id)) || {})
    }));
    if (reimbursementsResponse) state.reimbursements = reimbursementsResponse.reimbursements || [];
    state.vendorPayments = vendorPaymentsResponse.vendor_payments || [];
    state.advances = advancesResponse.advances || [];
    state.advanceSettlements = advanceSettlementsResponse.settlements || [];
    state.cashAccounts = cashAccountsResponse.cash_accounts || [];
    state.accountingConfig = accountingConfigResponse;
    state.approvals = approvalsResponse.approvals || [];
  }

  await refreshPublishedLpj();

  if (budgetButton) {
    budgetButton.hidden = !canManageBudget();
  }

  if (budgetBottomButton) {
    budgetBottomButton.hidden =
      !canManageBudget();
  }

  if (elements.realizationButton) {
    elements.realizationButton.hidden =
      !canManageBudget();
  }

  populateYearFilter();
  renderWorkflowData();

  render();
  populateOptions();
  if (state.publicDashboardError) {
    const message = escapeHtml(
      'Dashboard publik belum dapat dimuat: ' + state.publicDashboardError
    );
    elements.categoryChart.innerHTML =
      '<p class="empty-state">' + message + '</p>';
    elements.allocationRows.innerHTML =
      '<tr><td class="empty-cell" colspan="7">' + message + '</td></tr>';
    elements.activityRows.innerHTML =
      '<tr><td class="empty-cell" colspan="6">' + message + '</td></tr>';
  }
  setAuthMode(authMode);
}

async function refreshSupabaseHealth() {
  const statusChip = document.querySelector('.status-chip');
  if (!statusChip) return;

  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const health = await response.json();
    const label = health.database === 'connected'
      ? health.status === 'ok'
        ? 'Supabase terhubung'
        : health.features?.lookups === false
          ? 'Supabase terhubung · akses divisi/kategori perlu diperbaiki'
          : 'Supabase terhubung · migrasi fitur diperlukan'
      : 'Supabase tidak terhubung';
    statusChip.innerHTML =
      `<span class="status-dot"></span> ${escapeHtml(label)}`;
    statusChip.setAttribute('aria-label', label);
  } catch {
    const label = 'API AKSARA tidak dapat diperiksa';
    statusChip.innerHTML =
      `<span class="status-dot"></span> ${escapeHtml(label)}`;
    statusChip.setAttribute('aria-label', label);
  }
}

async function refreshPublishedLpj() {
  try {
    const published = await apiRequest('/api/lpj/published');
    state.publishedLpj = published.reports || [];
    state.publishedLpjError = '';
  } catch (error) {
    state.publishedLpj = [];
    state.publishedLpjError = error.message;
  }
}

/* =========================================================
   ACCESS
========================================================= */

function isFinanceRole() {
  return (
    !state.publicMode &&
    (
      state.roles.includes('admin') ||
      state.roles.includes('bendahara') ||
      ['admin', 'bendahara'].includes(state.profile?.peran)
    )
  );
}

function isMemberRole() {
  return (
    state.roles.includes('anggota') ||
    state.roles.includes('fungsionaris') ||
    ['anggota', 'fungsionaris'].includes(state.profile?.peran)
  );
}

function canManageBudget() {
  return isFinanceRole();
}

function unitScopedRecords(records, unitField = 'unit_id') {
  if (!isMemberRole() || isFinanceRole()) {
    return records;
  }
  const allowedUnitIds = new Set(state.memberUnitIds);
  if (!allowedUnitIds.size && state.profile?.unit_id != null) {
    allowedUnitIds.add(Number(state.profile.unit_id));
  }
  return records.filter((record) =>
    allowedUnitIds.has(Number(record[unitField]))
  );
}

function unitOptionsForCurrentUser() {
  if (
    state.publicMode ||
    isFinanceRole() ||
    state.roles.includes('admin') ||
    ['admin', 'bendahara'].includes(state.profile?.peran)
  ) {
    return state.units;
  }
  if (isMemberRole()) {
    const allowedUnitIds = new Set(state.memberUnitIds);
    if (!allowedUnitIds.size && state.profile?.unit_id != null) {
      allowedUnitIds.add(Number(state.profile.unit_id));
    }
    return state.units.filter((unit) => allowedUnitIds.has(Number(unit.id)));
  }
  return state.units.filter((unit) =>
    Number(unit.id) === Number(state.profile?.unit_id)
  );
}

document.querySelector('#access-role')?.addEventListener('change', (event) => {
  const unitSelect = document.querySelector('#access-unit');
  if (unitSelect) unitSelect.required = event.currentTarget.value === 'anggota';
});

document.querySelector('#access-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.roles.includes('admin')) {
    showToast('Hanya Admin Sistem yang dapat mengatur akses akun.', true);
    return;
  }

  const form = event.currentTarget;
  const submit = form.querySelector('button[type="submit"]');
  const values = Object.fromEntries(new FormData(form).entries());
  const unitId = values.unit_id ? Number(values.unit_id) : null;
  if (values.peran === 'anggota' && !unitId) {
    showToast('Pilih divisi untuk akun Anggota.', true);
    return;
  }

  submit.disabled = true;
  try {
    await supabaseRequest('rpc/aksara_assign_user_role', {
      method: 'POST',
      body: {
        p_profile_id: values.profile_id,
        p_role_code: values.peran,
        p_unit_id: unitId
      }
    });
    await loadData();
    showToast('Akses akun dan divisi berhasil diperbarui.');
  } catch (error) {
    showToast(`Pengaturan akses gagal: ${error.message}`, true);
  } finally {
    submit.disabled = false;
  }
});

function canDecideApproval(approval) {
  if (approval.required_role === 'bendahara') return isFinanceRole();
  if (approval.required_role === 'ketua_bendahara') {
    return state.roles.includes('ketua_bendahara');
  }
  if (approval.required_role === 'ketua_organisasi') {
    return state.roles.includes('ketua_organisasi');
  }
  return false;
}

function renderWorkflowData() {
  const programList = document.querySelector('#program-list');
  const reimbursementList = document.querySelector('#reimburse-list');
  const vendorList = document.querySelector('#vendor-payment-list');
  const advanceList = document.querySelector('#advance-list');
  const settlementReviewList = document.querySelector('#advance-settlement-review-list');
  if (!programList || !reimbursementList || !vendorList || !advanceList ||
    !settlementReviewList) return;
  renderPublishedLpj();
  const lpjManagement = document.querySelector('#lpj-management');
  if (lpjManagement) lpjManagement.hidden = !isFinanceRole();
  const accessManagement = document.querySelector('#access-management');
  if (accessManagement) accessManagement.hidden = !state.roles.includes('admin');
  const accessForm = document.querySelector('#access-form');
  if (accessForm) accessForm.hidden = !state.roles.includes('admin');
  const accessProfileSelect = document.querySelector('#access-profile');
  if (accessProfileSelect) {
    const previousProfile = accessProfileSelect.value;
    accessProfileSelect.innerHTML =
      '<option value="">Pilih anggota</option>' +
      state.accessProfiles.map((profile) =>
        `<option value="${escapeHtml(profile.id)}">${escapeHtml(profile.nama)} · ${escapeHtml(profile.peran)}</option>`
      ).join('');
    accessProfileSelect.value = previousProfile;
  }
  const accessUnitSelect = document.querySelector('#access-unit');
  if (accessUnitSelect) {
    const previousUnit = accessUnitSelect.value;
    accessUnitSelect.innerHTML = '<option value="">Pilih divisi (jika diperlukan)</option>' +
      state.units.map((unit) =>
        `<option value="${unit.id}">${escapeHtml(unit.nama)}</option>`
      ).join('');
    accessUnitSelect.value = previousUnit;
  }
  const accessRoleSelect = document.querySelector('#access-role');
  if (accessRoleSelect) {
    const accessUnitIsRequired = accessRoleSelect.value === 'anggota';
    const accessUnit = document.querySelector('#access-unit');
    if (accessUnit) accessUnit.required = accessUnitIsRequired;
  }
  const lpjProgram = document.querySelector('#lpj-program');
  if (lpjProgram) {
    const previousProgram = lpjProgram.value;
    lpjProgram.innerHTML = '<option value="">Pilih program kerja</option>' +
      state.programs.filter((program) => program.aktif)
        .map((program) => `<option value="${program.id}">${escapeHtml(program.nama)} · ${escapeHtml(program.unit_organisasi?.nama || '')}</option>`)
        .join('');
    lpjProgram.value = previousProgram;
  }
  const lpjYear = document.querySelector('#lpj-year');
  if (lpjYear) {
    const previousYear = lpjYear.value;
    const years = [...new Set([
      new Date().getFullYear(),
      ...state.budgets.map((budget) => Number(budget.tahun))
    ])].filter((year) => year >= 2000 && year <= 2100).sort((a, b) => b - a);
    lpjYear.innerHTML = years.map((year) =>
      `<option value="${year}">${year}</option>`
    ).join('');
    lpjYear.value = previousYear || String(new Date().getFullYear());
  }
  const lpjPreviewElement = document.querySelector('#lpj-preview');
  if (lpjPreviewElement) {
    lpjPreviewElement.innerHTML = state.lpjPreview
      ? renderLpjSnapshot(state.lpjPreview)
      : '<p class="empty-state">Pilih program dan tahun untuk melihat pratinjau.</p>';
  }
  const publishButton = document.querySelector('#publish-lpj');
  if (publishButton) publishButton.disabled = !state.lpjPreview;
  renderAuditLogs();
  const accountingConfig = document.querySelector('#accounting-config');
  if (accountingConfig) accountingConfig.hidden = !isFinanceRole();
  const vendorForm = document.querySelector('#vendor-payment-form');
  if (vendorForm) {
    vendorForm.hidden = !isMemberRole() || !state.profile?.unit_id;
  }
  const advanceForm = document.querySelector('#advance-form');
  if (advanceForm) {
    advanceForm.hidden =
      !isMemberRole() || !state.profile?.unit_id;
  }

  if (state.accountingConfig) {
    const recognitionSelect = document.querySelector('#reimbursement-policy');
    if (recognitionSelect) {
      recognitionSelect.value =
        state.accountingConfig.settings.reimbursement_recognition || 'pending';
    }
    const vendorRecognitionSelect = document.querySelector('#vendor-policy');
    if (vendorRecognitionSelect) {
      vendorRecognitionSelect.value =
        state.accountingConfig.settings.vendor_recognition || 'pending';
    }
    const categorySelect = document.querySelector('#expense-mapping-category');
    if (categorySelect) {
      categorySelect.innerHTML = '<option value="">Pilih kategori anggaran</option>' +
        state.categories
          .filter((category) => Number.isInteger(Number(category.id)))
          .map((category) => `<option value="${category.id}">${escapeHtml(category.nama)}</option>`)
          .join('');
    }
    const accountSelect = document.querySelector('#expense-mapping-account');
    if (accountSelect) {
      accountSelect.innerHTML = '<option value="">Pilih akun beban</option>' +
        state.accountingConfig.expense_accounts
          .map((account) => `<option value="${account.id}">${escapeHtml(account.code)} · ${escapeHtml(account.name)}</option>`)
          .join('');
    }
  }

  const plannedPrograms = new Map();
  unitScopedRecords(state.budgets).forEach((budget) => {
    const note = typeof budget.catatan === 'string' ? budget.catatan.trim() : '';
    if (!note) return;
    const unitId = Number(budget.unit_id);
    const normalizedNote = note.toLocaleLowerCase('id-ID');
    const key = unitId + ':' + normalizedNote;
    const entry = plannedPrograms.get(key) || {
      note,
      unitId,
      unitName: state.units.find((unit) => Number(unit.id) === unitId)?.nama || '',
      program: state.programs.find((program) =>
        Number(program.unit_id) === unitId && program.aktif &&
        String(program.nama || '').trim().toLocaleLowerCase('id-ID') === normalizedNote
      ),
      years: new Set()
    };
    entry.years.add(String(budget.tahun || ''));
    plannedPrograms.set(key, entry);
  });
  const plannedProgramEntries = [...plannedPrograms.values()];
  programList.innerHTML = plannedProgramEntries.length
    ? plannedProgramEntries.map((entry) =>
      '<article class="program-card">' +
        '<strong>' + escapeHtml(entry.note) + '</strong>' +
        '<span>' + escapeHtml(entry.unitName) + (entry.years.size ? ' · ' + escapeHtml([...entry.years].join(', ')) : '') + '</span>' +
        '<small>' + (entry.program ? 'Tertaut ke Program Kerja' : 'Belum cocok dengan Program Kerja aktif') + '</small>' +
      '</article>'
    ).join('')
    : '<p class="empty-state">Belum ada keterangan/catatan pada perencanaan anggaran.</p>';


  const planOptions = document.querySelector('#reimburse-plan-options');
  const reimbursePlanInput = document.querySelector('#reimburse-plan-note');
  const planNoteSuggestions = document.querySelector('#reimburse-plan-notes');
  const reimburseProgramInput = document.querySelector('#reimburse-proker');
  const reimburseBudgetInput = document.querySelector('#reimburse-budget');
  if (planOptions && reimbursePlanInput && planNoteSuggestions && reimburseProgramInput && reimburseBudgetInput) {
    const programs = unitScopedRecords(state.programs).filter((program) => program.aktif);
    const budgets = unitScopedRecords(state.budgets).filter((budget) =>
      getRemaining(budget) > 0 && typeof budget.catatan === 'string' && budget.catatan.trim()
    );
    const plans = budgets.map((budget) => {
      const note = budget.catatan.trim();
      const normalizedNote = note.toLocaleLowerCase('id-ID');
      const program = programs.find((candidate) =>
        Number(candidate.unit_id) === Number(budget.unit_id) &&
        String(candidate.nama || '').trim().toLocaleLowerCase('id-ID') === normalizedNote
      );
      return { budget, note, program };
    });
    const selectedBudgetId = String(reimburseBudgetInput.value || '');
    planNoteSuggestions.innerHTML = [...new Set(
      plans.filter((plan) => plan.program).map((plan) => plan.note)
    )].map((note) => '<option value="' + escapeHtml(note) + '"></option>').join('');
    planOptions.innerHTML = plans.length
      ? plans.map((plan) => {
        const { budget, note, program } = plan;
        const selected = String(budget.id) === selectedBudgetId;
        return '<button class="selection-card' + (selected ? ' is-selected' : '') + '" type="button" data-plan-program="' +
          (program ? escapeHtml(program.id) : '') + '" data-plan-budget="' + escapeHtml(budget.id) +
          '" data-plan-note="' + escapeHtml(note) + '" aria-pressed="' + String(selected) + '"' +
          (program ? '' : ' disabled') + '>' +
          '<strong>' + escapeHtml(note) + '</strong>' +
          '<span>' + escapeHtml(budget.kategori_anggaran?.nama || 'Kategori') + ' · ' + escapeHtml(budget.tahun || '') + '</span>' +
          '<small>Sisa anggaran ' + escapeHtml(amount(getRemaining(budget))) + '</small>' +
          (program ? '' : '<small>Catatan belum cocok dengan Program Kerja aktif. Samakan nama pada catatan dan daftar Program Kerja.</small>') +
          '</button>';
      }).join('')
      : '<p class="empty-state">Belum ada catatan perencanaan anggaran dengan sisa pagu.</p>';
    const clearPlanSelection = () => {
      reimburseProgramInput.value = '';
      reimburseBudgetInput.value = '';
      planOptions.querySelectorAll('button[data-plan-budget]').forEach((choice) => {
        choice.classList.remove('is-selected');
        choice.setAttribute('aria-pressed', 'false');
      });
    };
    const selectPlan = (button) => {
      reimbursePlanInput.value = button.dataset.planNote || '';
      reimburseProgramInput.value = button.dataset.planProgram || '';
      reimburseBudgetInput.value = button.dataset.planBudget || '';
      planOptions.querySelectorAll('button[data-plan-budget]').forEach((choice) => {
        const selected = choice === button;
        choice.classList.toggle('is-selected', selected);
        choice.setAttribute('aria-pressed', String(selected));
      });
    };
    planOptions.onclick = (event) => {
      const button = event.target.closest('button[data-plan-budget]');
      if (button && !button.disabled) selectPlan(button);
    };
    reimbursePlanInput.oninput = () => {
      const typedNote = reimbursePlanInput.value.trim().toLocaleLowerCase('id-ID');
      const matches = [...planOptions.querySelectorAll('button[data-plan-budget]')].filter((button) =>
        !button.disabled && String(button.dataset.planNote || '').trim().toLocaleLowerCase('id-ID') === typedNote
      );
      if (typedNote && matches.length === 1) {
        selectPlan(matches[0]);
      } else {
        clearPlanSelection();
      }
    };
  }

  const vendorUnitSelect = document.querySelector('#vendor-unit');
  if (vendorUnitSelect) {
    vendorUnitSelect.innerHTML = '<option value="">Pilih divisi</option>' +
      unitOptionsForCurrentUser().map((unit) =>
        `<option value="${unit.id}">${escapeHtml(unit.nama)}</option>`
      ).join('');
  }
  const vendorProgramSelect = document.querySelector('#vendor-program');
  if (vendorProgramSelect) {
    vendorProgramSelect.innerHTML = '<option value="">Pilih program kerja</option>' +
      unitScopedRecords(state.programs).filter((program) => program.aktif)
        .map((program) => `<option value="${program.id}">${escapeHtml(program.nama)}</option>`)
        .join('');
  }
  const vendorBudgetSelect = document.querySelector('#vendor-budget');
  if (vendorBudgetSelect) {
    vendorBudgetSelect.innerHTML = '<option value="">Pilih alokasi</option>' +
      unitScopedRecords(state.budgets)
        .filter((budget) => Number(budget.jumlah_anggaran) > 0)
        .map((budget) => `<option value="${budget.id}">${escapeHtml(budget.kategori_anggaran?.nama || 'Kategori')} · ${budget.tahun}</option>`)
        .join('');
  }
  const advanceUnitSelect = document.querySelector('#advance-unit');
  if (advanceUnitSelect) {
    advanceUnitSelect.innerHTML = '<option value="">Pilih divisi</option>' +
      unitOptionsForCurrentUser().map((unit) =>
        `<option value="${unit.id}">${escapeHtml(unit.nama)}</option>`
      ).join('');
  }
  const advanceProgramSelect = document.querySelector('#advance-program');
  if (advanceProgramSelect) {
    advanceProgramSelect.innerHTML = '<option value="">Pilih program kerja</option>' +
      unitScopedRecords(state.programs).filter((program) => program.aktif)
        .map((program) => `<option value="${program.id}">${escapeHtml(program.nama)}</option>`)
        .join('');
  }
  const settlementReturnAccount = document.querySelector('#settlement-return-account');
  if (settlementReturnAccount) {
    settlementReturnAccount.innerHTML = '<option value="">Pilih rekening penerima pengembalian</option>' +
      state.cashAccounts.map((account) =>
        `<option value="${account.id}">${escapeHtml(account.name)} (${escapeHtml(account.code)})</option>`
      ).join('');
  }
  document.querySelectorAll('#advance-settlement-items [data-settlement-budget]').forEach((select) => {
    const selected = select.value;
    select.innerHTML = '<option value="">Pilih alokasi</option>' +
      state.budgets.map((budget) =>
        `<option value="${budget.id}">${escapeHtml(budget.kategori_anggaran?.nama || 'Kategori')} · ${budget.tahun}</option>`
      ).join('');
    select.value = selected;
  });

  const statusLabels = {
    menunggu: 'Menunggu verifikasi dan persetujuan',
    disetujui: 'Disetujui final - menunggu pembayaran',
    ditolak: 'Ditolak',
    dibayar: 'Dibayar'
  };
  const requestCards = state.reimbursements.map((request) => `
    <article class="reimburse-card">
      <div>
        <strong>${escapeHtml(request.document_no || `REI-${request.id}`)} · ${escapeHtml(request.uraian)}</strong>
        <span>${dateFormat.format(new Date(`${request.tanggal_pengeluaran}T00:00:00`))} · ${amount(request.jumlah)}</span>
        <small>Program kerja: ${escapeHtml(state.budgets.find((budget) => Number(budget.id) === Number(request.anggaran_id))?.catatan || 'Catatan perencanaan belum tersedia')}</small>
        <small>${escapeHtml(statusLabels[request.status] || request.status)}</small>
        ${renderEvidence(request.receipts)}
      </div>
      ${
        isFinanceRole() && request.status === 'disetujui'
          ? `<label class="payment-account-label">Rekening<select data-payment-account="${request.id}" required>
              <option value="">Pilih rekening</option>
              ${state.cashAccounts.map((account) => `<option value="${account.id}">${escapeHtml(account.name)} (${escapeHtml(account.code)})</option>`).join('')}
            </select></label>
            <button class="button button-outline" type="button" data-pay-reimbursement="${request.id}" ${state.cashAccounts.length ? '' : 'disabled'}>Catat pembayaran</button>`
          : ''
      }
    </article>
  `);
  const vendorStatusLabels = {
    submitted: 'Menunggu verifikasi dan persetujuan',
    approved: 'Disetujui final - menunggu pembayaran',
    rejected: 'Ditolak',
    paid: 'Dibayar',
    cancelled: 'Dibatalkan'
  };
  vendorList.innerHTML = state.vendorPayments.length
    ? state.vendorPayments.map((payment) => `
        <article class="reimburse-card">
          <div>
            <strong>${escapeHtml(payment.document_no)} · ${escapeHtml(payment.vendor_name)}</strong>
            <span>${escapeHtml(payment.description)} · ${amount(payment.amount)}</span>
            <small>${escapeHtml(vendorStatusLabels[payment.status] || payment.status)}</small>
            ${renderEvidence(payment.receipts)}
          </div>
          ${
            isFinanceRole() && payment.status === 'approved'
              ? `<label class="payment-account-label">Rekening<select data-vendor-payment-account="${payment.id}" required>
                  <option value="">Pilih rekening</option>
                  ${state.cashAccounts.map((account) => `<option value="${account.id}">${escapeHtml(account.name)} (${escapeHtml(account.code)})</option>`).join('')}
                </select></label>
                <button class="button button-outline" type="button" data-pay-vendor-payment="${payment.id}" ${state.cashAccounts.length ? '' : 'disabled'}>Catat pembayaran</button>`
              : ''
          }
        </article>
      `).join('')
    : '<p class="empty-state">Belum ada pengajuan pembayaran vendor.</p>';

  const advanceStatusLabels = {
    draft: 'Draft',
    submitted: 'Menunggu verifikasi dan persetujuan',
    approved: 'Disetujui final - menunggu pencairan',
    paid: 'Sudah dicairkan - menunggu pertanggungjawaban',
    settlement_pending: 'Menunggu verifikasi pertanggungjawaban',
    settled: 'Pertanggungjawaban selesai',
    rejected: 'Ditolak',
    cancelled: 'Dibatalkan'
  };
  advanceList.innerHTML = state.advances.length
    ? state.advances.map((advance) => `
        <article class="reimburse-card">
          <div>
            <strong>${escapeHtml(advance.document_no)} · ${escapeHtml(advance.purpose)}</strong>
            <span>${amount(advance.amount)}${advance.due_on ? ` · Tenggat ${escapeHtml(advance.due_on)}` : ''}</span>
            <small>${escapeHtml(advanceStatusLabels[advance.status] || advance.status)}</small>
          </div>
          ${
            isFinanceRole() && advance.status === 'approved'
              ? `<label class="payment-account-label">Rekening<select data-advance-account="${advance.id}" required>
                  <option value="">Pilih rekening</option>
                  ${state.cashAccounts.map((account) => `<option value="${account.id}">${escapeHtml(account.name)} (${escapeHtml(account.code)})</option>`).join('')}
                </select></label>
                <button class="button button-outline" type="button" data-pay-advance="${advance.id}" ${state.cashAccounts.length ? '' : 'disabled'}>Catat pencairan</button>`
              : ''
          }
          ${
            advance.status === 'paid' && advance.requested_by === state.profile?.id
              ? `<button class="button button-outline" type="button" data-open-advance-settlement="${advance.id}" data-amount="${advance.amount}">Buat pertanggungjawaban</button>`
              : ''
          }
        </article>
      `).join('')
    : '<p class="empty-state">Belum ada pengajuan uang muka.</p>';

  const pendingSettlements = state.advanceSettlements
    .filter((settlement) => settlement.status === 'submitted');
  settlementReviewList.innerHTML = isFinanceRole() && pendingSettlements.length
    ? pendingSettlements.map((settlement) => `
        <article class="reimburse-card">
          <div>
            <strong>${escapeHtml(settlement.document_no)} · Uang muka #${settlement.advance_id}</strong>
            <span>Pengeluaran ${amount(settlement.spent_amount)} · Pengembalian ${amount(settlement.returned_amount)}</span>
            <small>${escapeHtml(settlement.notes || 'Menunggu verifikasi Bendahara')}</small>
            ${renderEvidence(settlement.receipts)}
          </div>
          <button class="button button-outline" type="button" data-open-settlement-review="${settlement.id}">Verifikasi</button>
        </article>
      `).join('')
    : '<p class="empty-state">Tidak ada pertanggungjawaban yang menunggu verifikasi.</p>';

  const roleLabels = {
    bendahara: 'Verifikasi Bendahara',
    ketua_bendahara: 'Persetujuan Ketua Bendahara',
    ketua_organisasi: 'Persetujuan Ketua Organisasi'
  };
  const pendingCards = state.approvals
    .filter((approval) => approval.decision === 'pending')
    .map((approval) => `
      <article class="reimburse-card approval-card">
        <div>
          <strong>${escapeHtml(approval.subject_type)} #${approval.subject_id}</strong>
          <span>${escapeHtml(roleLabels[approval.required_role] || approval.required_role)} · Tahap ${approval.step_number}/3</span>
          <small>${amount(approval.amount_snapshot)} · Menunggu keputusan</small>
        </div>
        ${
          canDecideApproval(approval)
            ? `<button class="button button-primary" type="button" data-open-approval="${approval.id}">Tinjau</button>`
            : ''
        }
      </article>
    `);

  const cards = [...pendingCards, ...requestCards]; if (state.reimbursementsError) cards.unshift(`<p class="form-error" role="alert">${escapeHtml(state.reimbursementsError)}</p>`);
  reimbursementList.innerHTML = cards.length
    ? cards.join('')
    : '<p class="empty-state">Belum ada pengajuan atau tugas persetujuan.</p>';

  const pendingCount = document.querySelector('#pending-count');
  if (pendingCount) {
    pendingCount.textContent = `${state.approvals.filter((item) =>
      item.decision === 'pending' && canDecideApproval(item)
    ).length} menunggu`;
  }
}

function addAdvanceSettlementItem() {
  const template = document.querySelector('#advance-settlement-item-template');
  const container = document.querySelector('#advance-settlement-items');
  const fragment = template.content.cloneNode(true);
  const budgetSelect = fragment.querySelector('[data-settlement-budget]');
  budgetSelect.innerHTML = '<option value="">Pilih alokasi</option>' +
    state.budgets.map((budget) =>
      `<option value="${budget.id}">${escapeHtml(budget.kategori_anggaran?.nama || 'Kategori')} · ${budget.tahun}</option>`
    ).join('');
  container.append(fragment);
}


/* =========================================================
   DASHBOARD
========================================================= */

function renderMetrics() {
  const budgets = getVisibleBudgets();

  const totalBudget =
    budgets.reduce(
      (sum, budget) =>
        sum + Number(budget.jumlah_anggaran),
      0
    );

  const totalRealized =
    budgets.reduce(
      (sum, budget) =>
        sum + getRealized(budget),
      0
    );

  const totalRemaining =
    Math.max(
      0,
      totalBudget - totalRealized
    );

  const realizationCount =
    getRealizations().length;

  const rate =
    totalBudget
      ? Math.round(
          (totalRealized / totalBudget) * 100
        )
      : 0;

  elements.totalBudget.textContent =
    amount(totalBudget);

  elements.totalRealized.textContent =
    amount(totalRealized);

  elements.totalRemaining.textContent =
    amount(totalRemaining);

  elements.absorption.textContent =
    `${rate}%`;

  elements.budgetCount.textContent =
    `${budgets.length} alokasi anggaran`;

  elements.realizationCount.textContent =
    `${realizationCount} transaksi tercatat`;

  document.querySelector(
    '#current-year'
  ).textContent =
    selectedYear === 'all'
      ? 'Semua tahun'
      : selectedYear;

  document.querySelector(
    '#ring-rate'
  ).textContent = `${rate}%`;

  document.querySelector(
    '#ring-chart'
  ).style.background =
    `conic-gradient(#d65f89 ${
      Math.min(rate, 100) * 3.6
    }deg, #f2e9ed 0deg)`;

  document.querySelector(
    '#ring-chart'
  ).setAttribute(
    'aria-label',
    `Serapan anggaran ${rate} persen`
  );

  document.querySelector(
    '#insight-realized'
  ).textContent =
    amount(totalRealized);

  document.querySelector(
    '#insight-remaining'
  ).textContent =
    amount(totalRemaining);

  document.querySelector(
    '#insight-caption'
  ).textContent =
    budgets.length
      ? `${realizationCount} transaksi tercatat pada ${budgets.length} alokasi.`
      : 'Data akan tampil setelah anggaran ditambahkan.';
}

function renderCategoryChart() {
  const groups = new Map();

  getVisibleBudgets().forEach((budget) => {
    const category =
      budget.kategori_anggaran || {
        id: 'other',
        nama: 'Lainnya',
        warna: '#c94e79'
      };

    const group =
      groups.get(category.id) || {
        ...category,
        allocated: 0,
        realized: 0
      };

    group.allocated +=
      Number(budget.jumlah_anggaran);

    group.realized +=
      getRealized(budget);

    groups.set(category.id, group);
  });

  const categories =
    [...groups.values()].sort(
      (first, second) =>
        second.allocated - first.allocated
    );

  const total =
    categories.reduce(
      (sum, category) =>
        sum + category.allocated,
      0
    );

  if (!categories.length) {
    elements.categoryChart.innerHTML =
      '<p class="category-empty">Belum ada alokasi. Tambahkan anggaran untuk melihat sebaran dana.</p>';

    return;
  }

  elements.categoryChart.innerHTML =
    categories.map((category) => {
      const percentage =
        total
          ? Math.round(
              (category.allocated / total) * 100
            )
          : 0;

      const color =
        safeColor(category.warna);

      return `
        <div class="category-row">
          <div class="category-row-top">
            <span class="category-name">
              <i
                class="category-swatch"
                style="background:${color}"
              ></i>

              ${escapeHtml(category.nama)}

              <span class="category-meta">
                ${percentage}%
              </span>
            </span>

            <span class="category-amount">
              ${amount(category.allocated)}
            </span>
          </div>

          <div class="bar-track">
            <div
              class="bar-fill"
              style="width:${percentage}%;background:${color}"
            ></div>
          </div>
        </div>
      `;
    }).join('');
}


/* =========================================================
   ALLOCATION TABLE
========================================================= */

function renderAllocations() {
  const searchInput =
    document.querySelector(
      '#allocation-search'
    );

  const query =
    searchInput?.value
      ?.trim()
      .toLocaleLowerCase('id-ID') || '';

  const visibleBudgets =
    getVisibleBudgets();

  const budgets =
    [...visibleBudgets].filter((budget) => {
      const searchable = [
        budget.kategori_anggaran?.nama,
        budget.unit_organisasi?.nama,
        budget.tahun,
        budget.catatan
      ]
        .join(' ')
        .toLocaleLowerCase('id-ID');

      return searchable.includes(query);
    });

  elements.allocationSummary.textContent =
    `${budgets.length} dari ${visibleBudgets.length} alokasi`;

  if (!budgets.length) {
    elements.allocationRows.innerHTML = `
      <tr>
        <td
          class="empty-cell"
          colspan="7"
        >
          ${
            visibleBudgets.length
              ? 'Tidak ada alokasi yang cocok dengan pencarian.'
              : 'Belum ada alokasi anggaran. Mulai dengan menambahkan anggaran pertama.'
          }
        </td>
      </tr>
    `;

    return;
  }

  elements.allocationRows.innerHTML =
    budgets.map((budget) => {
      const category =
        budget.kategori_anggaran || {
          nama: 'Kategori',
          warna: '#c94e79'
        };

      const allocated =
        Number(budget.jumlah_anggaran);

      const realized =
        getRealized(budget);

      const percentage =
        allocated
          ? Math.round(
              (realized / allocated) * 100
            )
          : 0;

      return `
        <tr>
          <td>
            <span class="table-category">
              <i
                class="category-swatch"
                style="background:${safeColor(category.warna)}"
              ></i>

              ${escapeHtml(category.nama)}
            </span>

            ${
              budget.catatan
                ? `
                  <span class="secondary-cell">
                    ${escapeHtml(budget.catatan)}
                  </span>
                `
                : ''
            }
          </td>

          <td>
            ${escapeHtml(
              budget.unit_organisasi?.nama || '-'
            )}
          </td>

          <td>
            ${escapeHtml(budget.tahun)}
          </td>

          <td class="money-cell">
            ${amount(allocated)}
          </td>

          <td>
            ${amount(realized)}
          </td>

          <td class="progress-cell">
            <div class="progress-label">
              <span>
                ${amount(realized)}
              </span>

              <strong>
                ${percentage}%
              </strong>
            </div>

            <div class="progress-mini">
              <span
                style="width:${Math.min(
                  percentage,
                  100
                )}%"
              ></span>
            </div>
          </td>

          <td>
            ${
              canManageBudget()
                ? `
                  <button
                    class="delete-button"
                    type="button"
                    data-realize-budget="${budget.id}"
                    aria-label="Catat realisasi untuk ${escapeHtml(category.nama)}"
                    title="Catat realisasi"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path d="M12 5v14M5 12h14"/>
                    </svg>
                  </button>
                `
                : `
                  <span class="secondary-cell">
                    Terbatas
                  </span>
                `
            }
          </td>
        </tr>
      `;
    }).join('');
}


/* =========================================================
   REALIZATION TABLE
========================================================= */

function renderActivity() {
  const realizations =
    getRealizations();

  const recent =
    realizations.slice(0, 8);

  elements.activitySummary.textContent =
    `${realizations.length} transaksi tercatat`;

  if (!recent.length) {
    elements.activityRows.innerHTML =
      `
        <tr>
          <td
            class="empty-cell"
            colspan="6"
          >
            Belum ada realisasi. Catat pengeluaran untuk mulai memperbarui laporan.
          </td>
        </tr>
      `;

    return;
  }

  elements.activityRows.innerHTML =
    recent.map((item) => `
      <tr>
        <td class="date-cell">
          ${dateFormat.format(
            new Date(
              `${item.tanggal}T00:00:00`
            )
          )}
        </td>

        <td>
          <span class="activity-description">
            ${escapeHtml(item.uraian)}
          </span>
        </td>

        <td>
          <span class="activity-allocation">
            ${escapeHtml(
              item.budget.kategori_anggaran?.nama ||
              'Kategori'
            )}
            ·
            ${escapeHtml(
              item.budget.unit_organisasi?.nama ||
              ''
            )}
          </span>
        </td>

        <td>
          ${
            item.nomor_bukti
              ? `
                <span class="receipt-tag">
                  ${escapeHtml(item.nomor_bukti)}
                </span>
              `
              : `
                <span class="secondary-cell">
                  -
                </span>
              `
          }
        </td>

        <td class="money-cell">
          ${amount(item.jumlah)}
        </td>

        <td><span class="secondary-cell">Tersimpan</span></td>
      </tr>
    `).join('');
}


/* =========================================================
   FORM OPTIONS
========================================================= */

function populateOptions() {
  const availableUnits = unitOptionsForCurrentUser();
  const unitSelect =
    document.querySelector('#budget-unit');

  const signupUnitSelect =
    document.querySelector('#auth-form [name="unit_nama"]');

  const categorySelect =
    document.querySelector('#budget-category');

  const budgetSelect =
    elements.realizationBudget;

  if (signupUnitSelect) {
    const previousUnit = signupUnitSelect.value;
    signupUnitSelect.innerHTML =
      `<option value="">${availableUnits.length ? 'Pilih divisi' : 'Belum ada divisi tersedia'}</option>` +
      availableUnits.map((unit) =>
        `<option value="${escapeHtml(unit.nama)}">${escapeHtml(unit.nama)}</option>`
      ).join('');
    signupUnitSelect.value = previousUnit;
    const signupButton = document.querySelector('#auth-submit');
    if (signupButton) {
      signupButton.disabled = authMode === 'signup' && !availableUnits.length;
    }
  }

  if (!unitSelect || !categorySelect) {
    return;
  }

  unitSelect.innerHTML =
    '<option value="">Pilih unit</option>' +
    availableUnits
      .map(
        (unit) =>
          `<option value="${unit.id}">
            ${escapeHtml(unit.nama)}
          </option>`
      )
      .join('');

  categorySelect.innerHTML =
    '<option value="">Pilih kategori</option>' +
    state.categories
      .map(
        (category) =>
          `<option value="${category.id}">
            ${escapeHtml(category.nama)}
          </option>`
      )
      .join('');

  const availableBudgets =
    getVisibleBudgets()
      .filter(
        (budget) =>
          getRemaining(budget) > 0
      );

  if (budgetSelect) {
    budgetSelect.innerHTML =
      '<option value="">Pilih alokasi</option>' +
      availableBudgets
        .map(
          (budget) =>
            `<option value="${budget.id}">
              ${escapeHtml(
                budget.kategori_anggaran?.nama ||
                'Kategori'
              )}
              ·
              ${escapeHtml(
                budget.unit_organisasi?.nama ||
                ''
              )}
              ·
              ${budget.tahun}
            </option>`
        )
        .join('');
  }

  if (elements.realizationButton) {
    elements.realizationButton.disabled =
      !availableBudgets.length;

    elements.realizationButton.hidden =
      !canManageBudget() ||
      document.body.dataset.view !== 'activity';
  }

  const bottomButton =
    document.querySelector(
      '#open-budget-modal-bottom'
    );

  if (bottomButton) {
    bottomButton.hidden =
      !canManageBudget();
  }
}

function render() {
  renderMetrics();
  renderCategoryChart();
  renderAllocations();
  renderActivity();
  populateOptions();
}

function populateYearFilter() {
  const years = new Set([
    String(new Date().getFullYear()),
    ...state.budgets.map(
      (budget) => String(budget.tahun)
    )
  ]);

  const options =
    [...years].sort(
      (first, second) =>
        Number(second) - Number(first)
    );

  elements.yearFilter.innerHTML =
    '<option value="all">Semua tahun</option>' +
    options
      .map(
        (year) =>
          `<option value="${year}">
            ${year}
          </option>`
      )
      .join('');

  if (
    selectedYear !== 'all' &&
    !years.has(selectedYear)
  ) {
    selectedYear =
      String(new Date().getFullYear());
  }

  elements.yearFilter.value =
    selectedYear;
}


/* =========================================================
   TOAST / MODAL
========================================================= */

function showToast(
  message,
  isError = false
) {
  clearTimeout(toastTimer);

  elements.toast.textContent =
    message;

  elements.toast.classList.toggle(
    'is-error',
    isError
  );

  elements.toast.classList.add(
    'is-visible'
  );

  toastTimer = setTimeout(
    () =>
      elements.toast.classList.remove(
        'is-visible'
      ),
    3400
  );
}

function openDialog(id) {
  const dialog =
    document.getElementById(id);

  setFormError(
    id === 'budget-modal'
      ? 'budget-error'
      : 'realization-error'
  );

  if (id === 'budget-modal') {
    document.querySelector(
      '#budget-year'
    ).value =
      String(new Date().getFullYear());
  }

  if (id === 'realization-modal') {
    const date = new Date();

    document.querySelector(
      '#realization-form [name="tanggal"]'
    ).value = [
      date.getFullYear(),
      String(
        date.getMonth() + 1
      ).padStart(2, '0'),
      String(
        date.getDate()
      ).padStart(2, '0')
    ].join('-');

    updateAllocationBalance();
  }

  dialog.showModal();
}

function updateAllocationBalance() {
  const budget =
    state.budgets.find(
      (item) =>
        String(item.id) ===
        elements.realizationBudget.value
    );

  if (!budget) {
    elements.allocationBalance.hidden =
      true;

    return;
  }

  elements.allocationBalance.hidden =
    false;

  elements.allocationBalance.textContent =
    `Sisa alokasi ini: ${amount(
      getRemaining(budget)
    )} dari ${amount(
      budget.jumlah_anggaran
    )}`;

  document.querySelector(
    '#realization-form [name="jumlah"]'
  ).max =
    String(getRemaining(budget));
}

function closeDialog(id) {
  document
    .getElementById(id)
    .close();
}

function setFormError(
  id,
  message = ''
) {
  const element =
    document.getElementById(id);

  if (element) {
    element.textContent =
      message;
  }
}


/* =========================================================
   SAVE BUDGET
========================================================= */

async function resolveOptionId(
  table,
  value
) {
  const numericId =
    Number(value);

  if (
    Number.isInteger(numericId) &&
    numericId > 0
  ) {
    return numericId;
  }

  const name =
    String(value || '').trim();

  if (!name) {
    throw new Error(
      'Pilihan unit/kategori belum dipilih.'
    );
  }

  const existing =
    await supabaseRequest(
      table,
      {
        query: {
          select: 'id',
          nama: `eq.${name}`,
          limit: '1'
        }
      }
    );

  if (existing.length) {
    return existing[0].id;
  }

  const created =
    await supabaseRequest(
      table,
      {
        method: 'POST',
        query: {
          select: 'id'
        },
        body: {
          nama: name
        },
        prefer: 'return=representation'
      }
    );

  if (!created.length) {
    throw new Error(
      `Gagal menyimpan pilihan ${name}.`
    );
  }

  return created[0].id;
}

async function saveBudget(
  payload
) {
  const [
    unitId,
    categoryId
  ] = await Promise.all([
    resolveOptionId(
      'unit_organisasi',
      payload.unit_id
    ),

    resolveOptionId(
      'kategori_anggaran',
      payload.kategori_id
    )
  ]);

  await apiRequest('/api/budgets', {
    method: 'POST',
    body: {
      unit_id: unitId,
      kategori_id: categoryId,
      tahun: Number(payload.tahun),
      jumlah_anggaran: Number(payload.jumlah_anggaran),
      catatan: payload.catatan.trim() || null
    }
  });
}


/* =========================================================
   SAVE REALIZATION
========================================================= */

async function saveRealization(
  payload
) {
  const budget =
    state.budgets.find(
      (item) =>
        String(item.id) ===
        String(payload.anggaran_id)
    );

  if (!budget) {
    throw new Error(
      'Alokasi anggaran tidak ditemukan.'
    );
  }

  if (
    Number(payload.jumlah) >
    getRemaining(budget)
  ) {
    throw new Error(
      'Realisasi melebihi sisa anggaran pada alokasi ini.'
    );
  }

  await apiRequest('/api/realizations', {
    method: 'POST',
    body: {
      anggaran_id: Number(payload.anggaran_id),
      tanggal: payload.tanggal,
      uraian: payload.uraian.trim(),
      jumlah: Number(payload.jumlah),
      nomor_bukti: payload.nomor_bukti.trim() || null
    }
  });
}


/* =========================================================
   GENERIC FORM SUBMIT
========================================================= */

async function submitForm(
  event,
  action,
  modalId,
  errorId,
  successMessage
) {
  event.preventDefault();

  const form =
    event.currentTarget;

  const submitButton =
    form.querySelector(
      '[type="submit"]'
    );

  const payload =
    Object.fromEntries(
      new FormData(form).entries()
    );

  submitButton.disabled =
    true;

  setFormError(errorId);

  try {
    if (action === 'budget') {
      await saveBudget(payload);

      selectedYear =
        String(payload.tahun);
    } else {
      await saveRealization(
        payload
      );
    }

    form.reset();

    closeDialog(modalId);

    await loadData();

    showToast(
      successMessage
    );

  } catch (error) {
    setFormError(
      errorId,
      error.message
    );

  } finally {
    submitButton.disabled =
      false;
  }
}


/* =========================================================
   DATE
========================================================= */

document.querySelector(
  '#today-label'
).textContent =
  new Intl.DateTimeFormat(
    'id-ID',
    {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    }
  ).format(new Date());


/* =========================================================
   AUTH UI
========================================================= */

function setAuthMode(mode) {
  authMode = mode;

  const isSignup =
    mode === 'signup';

  document.querySelector(
    '#signup-fields'
  ).hidden = !isSignup;

  document.querySelector(
    '#auth-title'
  ).textContent =
    isSignup
      ? 'Daftar sebagai anggota'
      : 'Masuk ke AKSARA';

  document.querySelector(
    '#auth-mode-label'
  ).textContent =
    isSignup
      ? 'AKUN ANGGOTA'
      : 'RUANG KERJA ORGANISASI';

  document.querySelector(
    '#auth-description'
  ).textContent =
    isSignup
      ? 'Pilih divisi Anda untuk memulai.'
      : 'Gunakan akun organisasi Anda untuk melanjutkan.';

  document.querySelector(
    '#auth-submit'
  ).textContent =
    isSignup
      ? 'Buat akun'
      : 'Masuk';

  document.querySelector(
    '#auth-switch'
  ).textContent =
    isSignup
      ? 'Sudah punya akun? Masuk'
      : 'Belum punya akun? Daftar sebagai anggota';

  document.querySelector(
    '#auth-form [name="nama"]'
  ).required = isSignup;

  document.querySelector(
    '#auth-form [name="unit_nama"]'
  ).required = isSignup;

  const passwordInput = document.querySelector(
    '#auth-form [name="password"]'
  );
  if (isSignup) {
    passwordInput.minLength = 8;
    passwordInput.autocomplete = 'new-password';
  } else {
    passwordInput.removeAttribute('minlength');
    passwordInput.autocomplete = 'current-password';
  }

  const errorMessage = document.querySelector('#auth-error');
  errorMessage.textContent = isSignup && !state.units.length
    ? 'Pendaftaran belum tersedia karena belum ada divisi di Supabase. Hubungi Admin Sistem.'
    : '';
  document.querySelector('#auth-submit').disabled =
    isSignup && !state.units.length;
}

document.querySelector(
  '#auth-switch'
).addEventListener(
  'click',
  () =>
    setAuthMode(
      authMode === 'signup'
        ? 'signin'
        : 'signup'
    )
);

document.querySelector(
  '#login-button'
).addEventListener(
  'click',
  () => {
    document.body.dataset.auth =
      'login';

    setAuthMode('signin');
  }
);

document.querySelector(
  '#auth-skip'
).addEventListener(
  'click',
  () => {
    saveAuthSession(null);

    document.body.dataset.auth =
      'public';

    loadData().catch(
      (error) =>
        showToast(
          error.message,
          true
        )
    );
  }
);

document.querySelector(
  '#auth-form'
).addEventListener(
  'submit',
  async (event) => {
    event.preventDefault();

    const form =
      event.currentTarget;

    const submit =
      document.querySelector(
        '#auth-submit'
      );

    const data =
      Object.fromEntries(
        new FormData(form).entries()
      );

    submit.disabled = true;

    document.querySelector(
      '#auth-error'
    ).textContent = '';

    try {
      if (authMode === 'signup') {

        const signupResult = await supabaseAuthRequest(
          'signup',
          {
            email: data.email,
            password: data.password,

            data: {
              nama:
                data.nama.trim(),

              unit_nama:
                data.unit_nama
            }
          }
        );

        if (signupResult.access_token) {
          setAuthMode('signin');
          saveAuthSession(signupResult);
          await loadData();
        } else {
          setAuthMode('signin');
          document.querySelector(
            '#auth-error'
          ).textContent =
            'Akun dibuat. Cek email untuk konfirmasi jika diminta, lalu masuk.';
        }

      } else {

        const session =
          await supabaseAuthRequest(
            'token?grant_type=password',
            {
              email: data.email,
              password: data.password
            }
          );

        saveAuthSession(session);

        await loadData();
      }

    } catch (error) {

      document.querySelector(
        '#auth-error'
      ).textContent =
        error.message;

    } finally {

      submit.disabled = false;
    }
  }
);

document.querySelector(
  '#logout-button'
).addEventListener(
  'click',
  () => {
    saveAuthSession(null);

    state.profile = null;
    state.publicMode = true;

    document.body.dataset.auth =
      'public';

    setAuthMode('signin');

    loadData().catch(
      (error) =>
        showToast(
          error.message,
          true
        )
    );
  }
);


/* =========================================================
   YEAR
========================================================= */

const yearSelect =
  document.querySelector(
    '#budget-year'
  );

const currentYear =
  new Date().getFullYear();

yearSelect.innerHTML =
  [
    currentYear - 1,
    currentYear,
    currentYear + 1
  ]
    .map(
      (year) =>
        `<option value="${year}">
          ${year}
        </option>`
    )
    .join('');


/* =========================================================
   MODALS
========================================================= */

document.querySelector('#open-budget-modal').addEventListener(
  'click',
  () => {
    openDialog('budget-modal');
  }
);

document.querySelector(
  '#open-budget-modal-bottom'
).addEventListener(
  'click',
  () =>
    openDialog(
      'budget-modal'
    )
);

elements.realizationButton.addEventListener(
  'click',
  () =>
    openDialog(
      'realization-modal'
    )
);

document.querySelectorAll(
  '[data-close]'
).forEach(
  (button) =>
    button.addEventListener(
      'click',
      () =>
        closeDialog(
          button.dataset.close
        )
    )
);


/* =========================================================
   BUDGET FORM
========================================================= */

document.querySelector(
  '#budget-form'
).addEventListener(
  'submit',
  (event) =>
    submitForm(
      event,
      'budget',
      'budget-modal',
      'budget-error',
      'Anggaran berhasil ditambahkan.'
    )
);


/* =========================================================
   REALIZATION FORM
========================================================= */

document.querySelector(
  '#realization-form'
).addEventListener(
  'submit',
  (event) =>
    submitForm(
      event,
      'realization',
      'realization-modal',
      'realization-error',
      'Realisasi berhasil dicatat.'
    )
);

elements.realizationBudget.addEventListener(
  'change',
  updateAllocationBalance
);


/* =========================================================
   SEARCH / FILTER
========================================================= */

document.querySelector(
  '#allocation-search'
).addEventListener(
  'input',
  renderAllocations
);

elements.yearFilter.addEventListener(
  'change',
  () => {
    selectedYear =
      elements.yearFilter.value;

    render();
  }
);


/* =========================================================
   CATAT REALISASI DARI TABEL ANGGARAN
========================================================= */

document.querySelector(
  '#allocation-rows'
).addEventListener(
  'click',
  (event) => {
    const button =
      event.target.closest(
        '[data-realize-budget]'
      );

    if (!button) {
      return;
    }

    elements.realizationBudget.value =
      button.dataset.realizeBudget;

    openDialog(
      'realization-modal'
    );
  }
);


/* =========================================================
   PAGE NAVIGATION
========================================================= */

const viewContent = {
  dashboard: {
    breadcrumb:
      'Dashboard Anggaran',

    eyebrow:
      'PENGELOLAAN KEUANGAN ORGANISASI',

    title:
      'Dashboard Anggaran',

    subtitle:
      'Pantau pagu, realisasi, dan saldo keuangan organisasi.'
  },

  allocations: {
    breadcrumb:
      'Alokasi Anggaran',

    eyebrow:
      'PERENCANAAN DAN PENGENDALIAN',

    title:
      'Alokasi Anggaran',

    subtitle:
      'Kelola pagu dan tinjau penggunaan dana setiap divisi.'
  },

  activity: {
    breadcrumb:
      'Realisasi',

    eyebrow:
      'PENCATATAN TRANSAKSI',

    title:
      'Realisasi Anggaran',

    subtitle:
      'Tinjau transaksi dan catat penggunaan dana.'
  },

  programs: {
    breadcrumb: 'Program Kerja',
    eyebrow: 'PERENCANAAN KEGIATAN',
    title: 'Program Kerja',
    subtitle: 'Program kerja dikelola per unit organisasi.'
  },

  reimburse: {
    breadcrumb: 'Pengajuan dan Persetujuan',
    eyebrow: 'ALUR PENGAJUAN KEUANGAN',
    title: 'Pengajuan dan Persetujuan',
    subtitle: 'Pengajuan memerlukan verifikasi Bendahara dan dua persetujuan berurutan.'
  },

  lpj: {
    breadcrumb: 'LPJ dan Transparansi',
    eyebrow: 'AKUNTABILITAS DAN KETERBUKAAN',
    title: 'LPJ & Transparansi Keuangan',
    subtitle: 'Tinjau ringkasan terpublikasi dan arsip LPJ versi tetap.'
  }
};

document.querySelectorAll(
  '.main-nav [data-view]'
).forEach(
  (button) =>
    button.addEventListener(
      'click',
      () => {
        const view =
          button.dataset.view;

        const content =
          viewContent[view];

        if (!content) {
          return;
        }

        document.body.dataset.view =
          view;

        document.querySelectorAll(
          '.main-nav [data-view]'
        ).forEach(
          (item) => {
            const active =
              item === button;

            item.classList.toggle(
              'is-active',
              active
            );

            if (active) {
              item.setAttribute(
                'aria-current',
                'page'
              );
            } else {
              item.removeAttribute(
                'aria-current'
              );
            }
          }
        );

        document.querySelector(
          '#breadcrumb-current'
        ).textContent =
          content.breadcrumb;

        document.querySelector(
          '#page-eyebrow'
        ).textContent =
          content.eyebrow;

        document.querySelector(
          '#page-title'
        ).textContent =
          content.title;

        document.querySelector(
          '#page-subtitle'
        ).textContent =
          content.subtitle;

        const primaryAction = document.querySelector(
            '#open-budget-modal'
          );

        const realizationButton = document.querySelector(
             '#open-realization-modal'
          );
        if (primaryAction) {
          primaryAction.hidden =
            !canManageBudget() || !['dashboard', 'allocations'].includes(view);
        }

        if (elements.realizationButton) {
          elements.realizationButton.hidden =
            !canManageBudget() || view !== 'activity';
        }

        document.querySelector(
          '#page-action-label'
        ).textContent = 'Tambah anggaran';
   

        window.scrollTo({
          top: 0,
          behavior: 'smooth'
        });
      }
    )
);

document.querySelector('#reimburse-form').addEventListener(
  'submit',
  async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    const error = document.querySelector('#reimburse-error');
    const values = Object.fromEntries(new FormData(form).entries());
    const programId = Number(values.proker_id);
    const budgetId = Number(values.anggaran_id);
    delete values.program_note;
    const amountValue = Number(values.jumlah);
    const evidence = values.evidence;
    delete values.evidence;

    error.textContent = '';
    if (!Number.isInteger(programId) || programId < 1 || !Number.isInteger(budgetId) || budgetId < 1) {
      error.textContent = 'Ketik catatan perencanaan yang sesuai, lalu pilih alokasi bila ada beberapa pilihan.';
      return;
    }
    values.proker_id = programId;
    values.anggaran_id = budgetId;
    if (!Number.isFinite(amountValue) || amountValue <= 0) {
      error.textContent = 'Nominal harus lebih besar dari nol.';
      return;
    }

    submit.disabled = true;
    try {
      if (!form.dataset.requestId) {
        const request = await apiRequest('/api/reimbursements', {
          method: 'POST',
          body: {
            ...values,
            jumlah: amountValue,
            idempotency_key: crypto.randomUUID(),
            items: [{
              description: values.uraian.trim(),
              quantity: 1,
              unit_cost: amountValue,
              receipt_reference: values.nomor_bukti.trim() || null
            }]
          }
        });
        form.dataset.requestId = request.id;
      }
      if (evidence) {
        await uploadEvidence('reimbursement', form.dataset.requestId, evidence);
      }
      delete form.dataset.requestId;
      form.reset();
      await loadData();
      showToast('Pengajuan dikirim ke alur verifikasi.');
    } catch (requestError) {
      error.textContent = requestError.message;
    } finally {
      submit.disabled = false;
    }
  }
);

document.querySelector('#advance-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form).entries());
  const error = document.querySelector('#advance-error');
  const submit = form.querySelector('[type="submit"]');
  error.textContent = '';
  submit.disabled = true;
  try {
    await apiRequest('/api/advances', {
      method: 'POST',
      body: {
        ...values,
        unit_id: Number(values.unit_id),
        program_id: Number(values.program_id),
        amount: Number(values.amount)
      }
    });
    form.reset();
    await loadData();
    showToast('Pengajuan uang muka masuk ke alur persetujuan.');
  } catch (requestError) {
    error.textContent = requestError.message;
  } finally {
    submit.disabled = false;
  }
});

document.querySelector('#advance-list').addEventListener('click', async (event) => {
  const settlementButton = event.target.closest('[data-open-advance-settlement]');
  if (settlementButton) {
    const form = document.querySelector('#advance-settlement-form');
    form.reset();
    delete form.dataset.settlementId;
    form.elements.advance_id.value = settlementButton.dataset.openAdvanceSettlement;
    document.querySelector('#advance-settlement-summary').textContent =
      `Total pencairan ${amount(settlementButton.dataset.amount)}. Jumlah pengeluaran dan pengembalian wajib sama dengan nominal ini.`;
    document.querySelector('#advance-settlement-items').replaceChildren();
    addAdvanceSettlementItem();
    document.querySelector('#advance-settlement-error').textContent = '';
    openDialog('advance-settlement-modal');
    return;
  }
  const payoutButton = event.target.closest('[data-pay-advance]');
  if (!payoutButton) return;
  const accountSelect = payoutButton.parentElement.querySelector('[data-advance-account]');
  if (!accountSelect || !accountSelect.value) {
    showToast('Pilih rekening kas atau bank sebelum mencatat pencairan.', true);
    return;
  }
  payoutButton.disabled = true;
  try {
    await apiRequest(`/api/advances/${payoutButton.dataset.payAdvance}/pay`, {
      method: 'POST',
      body: { cash_account_id: Number(accountSelect.value) }
    });
    await loadData();
    showToast('Pencairan uang muka dan jurnal aset tercatat.');
  } catch (requestError) {
    payoutButton.disabled = false;
    showToast(requestError.message, true);
  }
});

document.querySelector('#add-advance-settlement-item').addEventListener('click', () => {
  addAdvanceSettlementItem();
});

document.querySelector('#advance-settlement-items').addEventListener('click', (event) => {
  const removeButton = event.target.closest('[data-remove-settlement-item]');
  if (removeButton) removeButton.closest('.settlement-item').remove();
});

document.querySelector('#advance-settlement-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = document.querySelector('#advance-settlement-error');
  const itemRows = [...form.querySelectorAll('.settlement-item')];
  const items = itemRows.map((row) => ({
    budget_id: Number(row.querySelector('[data-settlement-budget]').value),
    description: row.querySelector('[data-settlement-description]').value.trim(),
    quantity: Number(row.querySelector('[data-settlement-quantity]').value),
    unit_cost: Number(row.querySelector('[data-settlement-unit-cost]').value)
  }));
  const returnedAmount = Number(form.elements.returned_amount.value);
  const evidence = form.elements.evidence.files[0];
  error.textContent = '';
  if (items.some((item) => !Number.isInteger(item.budget_id) ||
    !item.description || !Number.isFinite(item.quantity) || item.quantity <= 0 ||
    !Number.isFinite(item.unit_cost) || item.unit_cost < 0) ||
    !Number.isFinite(returnedAmount) || returnedAmount < 0 ||
    (returnedAmount > 0 && !form.elements.returned_cash_account_id.value)) {
    error.textContent = 'Periksa rincian pengeluaran, nominal, dan rekening pengembalian.';
    return;
  }
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (!form.dataset.settlementId) {
      const settlement = await apiRequest(
        `/api/advances/${form.elements.advance_id.value}/settlements`,
        {
          method: 'POST',
          body: {
            items,
            returned_amount: returnedAmount,
            returned_cash_account_id: form.elements.returned_cash_account_id.value
              ? Number(form.elements.returned_cash_account_id.value) : null,
            notes: form.elements.notes.value.trim()
          }
        }
      );
      form.dataset.settlementId = settlement.id;
    }
    if (evidence) {
      await uploadEvidence(
        'advance_settlement',
        form.dataset.settlementId,
        evidence
      );
    }
    delete form.dataset.settlementId;
    closeDialog('advance-settlement-modal');
    await loadData();
    showToast('Pertanggungjawaban dikirim untuk verifikasi Bendahara.');
  } catch (requestError) {
    error.textContent = requestError.message;
  } finally {
    submit.disabled = false;
  }
});

document.querySelector('#advance-settlement-review-list').addEventListener('click', (event) => {
  const reviewButton = event.target.closest('[data-open-settlement-review]');
  if (!reviewButton) return;
  const form = document.querySelector('#review-form');
  form.elements.approval_id.value = '';
  form.elements.settlement_id.value = reviewButton.dataset.openSettlementReview;
  form.elements.catatan_persetujuan.value = '';
  document.querySelector('#review-error').textContent = '';
  openDialog('review-modal');
});

document.querySelector('#reimburse-list').addEventListener('click', async (event) => {
  const approvalButton = event.target.closest('[data-open-approval]');
  if (approvalButton) {
    const form = document.querySelector('#review-form');
    form.elements.approval_id.value = approvalButton.dataset.openApproval;
    form.elements.settlement_id.value = '';
    form.elements.catatan_persetujuan.value = '';
    document.querySelector('#review-error').textContent = '';
    openDialog('review-modal');
    return;
  }

  const payButton = event.target.closest('[data-pay-reimbursement]');
  if (!payButton) return;
  const accountSelect = payButton.parentElement.querySelector('[data-payment-account]');
  if (!accountSelect || !accountSelect.value) {
    showToast('Pilih rekening kas atau bank sebelum mencatat pembayaran.', true);
    return;
  }
  payButton.disabled = true;
  try {
    await apiRequest(`/api/reimbursements/${payButton.dataset.payReimbursement}/pay`, {
      method: 'POST',
      body: { cash_account_id: Number(accountSelect.value) }
    });
    await loadData();
    showToast('Pembayaran reimbursement tercatat.');
  } catch (requestError) {
    payButton.disabled = false;
    showToast(requestError.message, true);
  }
});

document.querySelector('#reimbursement-policy-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const recognition = form.elements.recognition.value;
  const error = document.querySelector('#accounting-config-error');
  error.textContent = '';
  if (!['on_approval', 'on_payment'].includes(recognition)) {
    error.textContent = 'Pilih kebijakan yang telah disetujui organisasi.';
    return;
  }
  try {
    await apiRequest('/api/accounting/reimbursement-policy', {
      method: 'POST',
      body: { recognition }
    });
    await loadData();
    showToast('Kebijakan pengakuan reimbursement tersimpan.');
  } catch (requestError) {
    error.textContent = requestError.message;
  }
});

document.querySelector('#vendor-policy-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const recognition = event.currentTarget.elements.recognition.value;
  const error = document.querySelector('#accounting-config-error');
  error.textContent = '';
  if (!['on_approval', 'on_payment'].includes(recognition)) {
    error.textContent = 'Pilih kebijakan vendor yang telah disetujui organisasi.';
    return;
  }
  try {
    await apiRequest('/api/accounting/vendor-policy', {
      method: 'POST',
      body: { recognition }
    });
    await loadData();
    showToast('Kebijakan pengakuan vendor tersimpan.');
  } catch (requestError) {
    error.textContent = requestError.message;
  }
});

document.querySelector('#expense-mapping-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const categoryId = Number(form.elements.category_id.value);
  const expenseAccountId = Number(form.elements.expense_account_id.value);
  const error = document.querySelector('#accounting-config-error');
  error.textContent = '';
  if (!Number.isInteger(categoryId) || !Number.isInteger(expenseAccountId)) {
    error.textContent = 'Pilih kategori dan akun beban.';
    return;
  }
  try {
    await apiRequest('/api/accounting/expense-mapping', {
      method: 'POST',
      body: { category_id: categoryId, expense_account_id: expenseAccountId }
    });
    await loadData();
    showToast('Pemetaan akun beban tersimpan.');
  } catch (requestError) {
    error.textContent = requestError.message;
  }
});

document.querySelector('#vendor-payment-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form).entries());
  const evidence = values.evidence;
  delete values.evidence;
  const error = document.querySelector('#vendor-payment-error');
  const submit = form.querySelector('[type="submit"]');
  error.textContent = '';
  submit.disabled = true;
  try {
    if (!form.dataset.requestId) {
      const payment = await apiRequest('/api/vendor-payments', {
        method: 'POST',
        body: {
          ...values,
          unit_id: Number(values.unit_id),
          program_id: Number(values.program_id),
          budget_id: Number(values.budget_id),
          amount: Number(values.amount)
        }
      });
      form.dataset.requestId = payment.id;
    }
    if (evidence) {
      await uploadEvidence('vendor_payment', form.dataset.requestId, evidence);
    }
    delete form.dataset.requestId;
    form.reset();
    await loadData();
    showToast('Pengajuan pembayaran vendor dikirim untuk ditinjau.');
  } catch (requestError) {
    error.textContent = requestError.message;
  } finally {
    submit.disabled = false;
  }
});

document.querySelector('#vendor-payment-list').addEventListener('click', async (event) => {
  const payButton = event.target.closest('[data-pay-vendor-payment]');
  if (!payButton) return;
  const accountSelect = payButton.parentElement.querySelector('[data-vendor-payment-account]');
  if (!accountSelect || !accountSelect.value) {
    showToast('Pilih rekening kas atau bank sebelum mencatat pembayaran.', true);
    return;
  }
  payButton.disabled = true;
  try {
    await apiRequest(`/api/vendor-payments/${payButton.dataset.payVendorPayment}/pay`, {
      method: 'POST',
      body: { cash_account_id: Number(accountSelect.value) }
    });
    await loadData();
    showToast('Pembayaran vendor dan jurnal tercatat.');
  } catch (requestError) {
    payButton.disabled = false;
    showToast(requestError.message, true);
  }
});

function syncLpjProgramDetails() {
  const programId = Number(document.querySelector('#lpj-program').value);
  const program = state.programs.find((item) => Number(item.id) === programId);
  document.querySelector('#lpj-responsible').value = program?.responsible_name || '';
  document.querySelector('#lpj-period-start').value = program?.period_start || '';
  document.querySelector('#lpj-period-end').value = program?.period_end || '';
  document.querySelector('#lpj-activity-date').value = program?.activity_date || '';
}

document.querySelector('#lpj-program').addEventListener('change', () => {
  state.lpjPreview = null;
  syncLpjProgramDetails();
  renderWorkflowData();
});

document.querySelector('#lpj-year').addEventListener('change', () => {
  state.lpjPreview = null;
  renderWorkflowData();
});

document.querySelector('#preview-lpj').addEventListener('click', async () => {
  const form = document.querySelector('#lpj-form');
  const programId = Number(form.elements.program_id.value);
  const fiscalYear = Number(form.elements.fiscal_year.value);
  const error = document.querySelector('#lpj-error');
  error.textContent = '';
  if (!Number.isInteger(programId) || programId < 1 ||
    !Number.isInteger(fiscalYear) || fiscalYear < 2000) {
    error.textContent = 'Pilih program kerja dan tahun fiskal.';
    return;
  }
  const selectedProgram = state.programs.find((item) => Number(item.id) === programId);
  const formValues = Object.fromEntries(new FormData(form).entries());
  if (!selectedProgram ||
    formValues.responsible_name !== selectedProgram.responsible_name ||
    formValues.period_start !== selectedProgram.period_start ||
    formValues.period_end !== selectedProgram.period_end ||
    formValues.activity_date !== selectedProgram.activity_date) {
    error.textContent = 'Simpan data penanggung jawab dan jadwal program sebelum memuat pratinjau.';
    return;
  }
  const button = document.querySelector('#preview-lpj');
  button.disabled = true;
  try {
    const result = await apiRequest(
      `/api/lpj/preview?program_id=${programId}&fiscal_year=${fiscalYear}`
    );
    state.lpjPreview = result.snapshot;
    renderWorkflowData();
  } catch (requestError) {
    error.textContent = requestError.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#save-lpj-details').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const form = document.querySelector('#lpj-form');
  const values = Object.fromEntries(new FormData(form).entries());
  const programId = Number(values.program_id);
  const error = document.querySelector('#lpj-error');
  error.textContent = '';
  if (!Number.isInteger(programId) || programId < 1) {
    error.textContent = 'Pilih program kerja terlebih dahulu.';
    return;
  }
  button.disabled = true;
  try {
    await apiRequest(`/api/programs/${programId}/reporting-details`, {
      method: 'PATCH',
      body: {
        responsible_name: values.responsible_name.trim(),
        period_start: values.period_start,
        period_end: values.period_end,
        activity_date: values.activity_date
      }
    });
    const program = state.programs.find((item) => Number(item.id) === programId);
    if (program) {
      program.responsible_name = values.responsible_name.trim();
      program.period_start = values.period_start;
      program.period_end = values.period_end;
      program.activity_date = values.activity_date;
    }
    state.lpjPreview = null;
    renderWorkflowData();
    showToast('Data penanggung jawab dan jadwal program disimpan.');
  } catch (requestError) {
    error.textContent = requestError.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#lpj-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form).entries());
  const error = document.querySelector('#lpj-error');
  const submit = document.querySelector('#publish-lpj');
  error.textContent = '';
  if (!state.lpjPreview ||
    Number(values.program_id) !== Number(state.lpjPreview.program?.id) ||
    Number(values.fiscal_year) !== Number(state.lpjPreview.program?.fiscal_year) ||
    values.responsible_name !== state.lpjPreview.program?.responsible_name ||
    values.period_start !== state.lpjPreview.program?.period_start ||
    values.period_end !== state.lpjPreview.program?.period_end ||
    values.activity_date !== state.lpjPreview.program?.activity_date) {
    error.textContent = 'Muat pratinjau ulang sebelum menerbitkan LPJ.';
    return;
  }
  submit.disabled = true;
  try {
    await apiRequest('/api/lpj/publish', {
      method: 'POST',
      body: {
        program_id: Number(values.program_id),
        fiscal_year: Number(values.fiscal_year),
        summary: values.summary.trim(),
        publication_note: values.publication_note.trim()
      }
    });
    state.lpjPreview = null;
    await refreshPublishedLpj();
    renderWorkflowData();
    showToast('Snapshot LPJ diterbitkan sebagai versi baru.');
  } catch (requestError) {
    error.textContent = requestError.message;
  } finally {
    submit.disabled = !state.lpjPreview;
  }
});

document.querySelector('#published-lpj-list').addEventListener('click', (event) => {
  const revisionButton = event.target.closest('[data-preview-revision]');
  if (revisionButton) {
    document.querySelector('#lpj-program').value = revisionButton.dataset.previewRevision;
    document.querySelector('#lpj-year').value = revisionButton.dataset.year;
    state.lpjPreview = null;
    syncLpjProgramDetails();
    renderWorkflowData();
    document.querySelector('#lpj-management').scrollIntoView({ behavior: 'smooth' });
    return;
  }
  const printButton = event.target.closest('[data-print-lpj]');
  if (!printButton) return;
  const report = state.publishedLpj.find(
    (item) => String(item.report_id) === printButton.dataset.printLpj
  );
  if (!report) {
    showToast('Snapshot LPJ tidak ditemukan. Muat ulang arsip.', true);
    return;
  }
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    showToast('Izinkan jendela baru untuk mencetak atau menyimpan PDF.', true);
    return;
  }
  printWindow.document.write(`<!doctype html>
    <html lang="id"><head><meta charset="utf-8"><title>${escapeHtml(report.document_no)}</title>
    <style>body{font:14px Arial,sans-serif;color:#30242b;margin:32px}h1{font-size:22px}
    h2{font-size:17px}table{width:100%;border-collapse:collapse;margin:18px 0}
    th,td{border:1px solid #bbb;padding:7px;text-align:left}th{background:#f4e8ee}
    .lpj-totals{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
    .lpj-totals span{padding:10px;border:1px solid #ddd}.lpj-totals strong{display:block}
    @media print{body{margin:12mm}}</style></head><body>
    <h1>Laporan Pertanggungjawaban Program</h1>
    <p>${escapeHtml(report.document_no)} · Versi ${escapeHtml(report.version_number)} · Terbit ${escapeHtml(report.published_at)}</p>
    ${renderLpjSnapshot(report.snapshot)}
    ${report.snapshot.summary ? `<h2>Ringkasan dan pengesahan Bendahara</h2><p>${escapeHtml(report.snapshot.summary)}</p>` : ''}
    </body></html>`);
  printWindow.addEventListener('load', () => printWindow.print(), { once: true });
  printWindow.document.close();
});

document.querySelector('#export-transactions').addEventListener('click', async () => {
  const filter = document.querySelector('#transaction-export-filter');
  const values = Object.fromEntries(new FormData(filter).entries());
  if (values.from && values.to && values.to < values.from) {
    showToast('Tanggal akhir tidak boleh lebih awal dari tanggal mulai.', true);
    return;
  }
  const query = new URLSearchParams();
  if (values.from) query.set('from', values.from);
  if (values.to) query.set('to', values.to);
  const token = authSession?.access_token;
  if (!token) {
    showToast('Masuk sebagai Bendahara untuk mengekspor transaksi.', true);
    return;
  }
  try {
    const response = await fetch(`/api/exports/transactions.xlsx?${query}`, {
      headers: { Authorization: 'Bearer ' + token }
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || 'Ekspor transaksi gagal.');
    }
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'aksara-transactions.xlsx';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (requestError) {
    showToast(requestError.message, true);
  }
});

document.querySelector('#load-audit-logs').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await apiRequest('/api/audit-logs');
    state.auditLogs = result.audit_logs || [];
    renderAuditLogs();
  } catch (requestError) {
    document.querySelector('#audit-log-list').innerHTML =
      `<p class="form-error">${escapeHtml(requestError.message)}</p>`;
  } finally {
    button.disabled = false;
  }
});

document.addEventListener('click', async (event) => {
  const downloadButton = event.target.closest('[data-download-evidence]');
  if (!downloadButton) return;
  downloadButton.disabled = true;
  try {
    await downloadEvidence(downloadButton.dataset.downloadEvidence);
  } catch (requestError) {
    showToast(requestError.message, true);
  } finally {
    downloadButton.disabled = false;
  }
});

document.querySelectorAll('#review-form [data-review]').forEach((button) => {
  button.addEventListener('click', async () => {
    const form = document.querySelector('#review-form');
    const approvalId = form.elements.approval_id.value;
    const settlementId = form.elements.settlement_id.value;
    const note = form.elements.catatan_persetujuan.value.trim();
    const error = document.querySelector('#review-error');
    error.textContent = '';
    if (!note) {
      error.textContent = 'Catatan keputusan wajib diisi, termasuk alasan penolakan.';
      return;
    }

    button.disabled = true;
    try {
      if (settlementId) {
        await apiRequest(`/api/advance-settlements/${settlementId}/decision`, {
          method: 'POST',
          body: {
            decision: button.dataset.review === 'approved' ? 'verified' : 'rejected',
            note
          }
        });
      } else {
        await apiRequest(`/api/approvals/${approvalId}/decision`, {
          method: 'POST',
          body: { decision: button.dataset.review, note }
        });
      }
      closeDialog('review-modal');
      await loadData();
      showToast(button.dataset.review === 'approved'
        ? 'Keputusan persetujuan tersimpan.'
        : 'Pengajuan ditolak dan alur dihentikan.');
    } catch (requestError) {
      error.textContent = requestError.message;
    } finally {
      button.disabled = false;
    }
  });
});


/* =========================================================
   START
========================================================= */

loadData().catch(
  (error) => {
    const connectionMessage =
      `Data aplikasi gagal dimuat: ${error.message}`;

    if (!authSession?.access_token) {
      document.body.dataset.auth =
        'public';
    }

    elements.categoryChart.textContent =
      connectionMessage;

    elements.categoryChart.classList.add(
      'category-empty'
    );

    elements.allocationRows.innerHTML =
      `
        <tr>
          <td
            class="empty-cell"
            colspan="7"
          >
            ${connectionMessage}
          </td>
        </tr>
      `;

    elements.activityRows.innerHTML =
      `
        <tr>
          <td
            class="empty-cell"
            colspan="6"
          >
            ${connectionMessage}
          </td>
        </tr>
      `;

    populateOptions();

    showToast(
      `Gagal memuat data aplikasi: ${error.message}`,
      true
    );
  }
);
