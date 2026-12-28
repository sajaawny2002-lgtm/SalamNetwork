'use strict';

/* ════════════════════════════════════════════════════════════
   الإعدادات
   ════════════════════════════════════════════════════════════ */
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';

const STORAGE_KEY = 'networkSalesDashboard_v36';
const SAFETY_KEY = 'networkSalesSafetySnapshot_v1';
// رابط دالة إدارة المستخدمين في Supabase: آخر جزء من رابطها (…/functions/v1/<هذا>). ليس بالضرورة اسمها.
const USERS_FUNCTION = 'super-function';
const ROLE_KEY = 'networkSalesRole_v1';
// تعريف الصلاحيات التفصيلية (تُفرض فعلياً في قاعدة البيانات عبر permissions.sql)
const PERM_DEFS = [
  { key: 'operations', label: 'تسجيل عمليات البيع وإضافة موزعين', def: 'add', opts: [['none', 'بدون'], ['add', 'مسموح']] },
  { key: 'routers', label: 'الراوترات', def: 'edit', opts: [['none', 'بدون'], ['view', 'عرض فقط'], ['edit', 'عرض وإضافة وتعديل وحذف']] },
  { key: 'health', label: 'صحة الشبكة (خط الإنترنت والـ CCR والمنافذ)', def: 'view', opts: [['none', 'بدون'], ['view', 'عرض']] },
  { key: 'hotspot', label: 'مستخدمو الهوتسبوت', def: 'view', opts: [['none', 'بدون'], ['view', 'عرض']] },
  { key: 'pppoe', label: 'اشتراكات PPPoE', def: 'edit', opts: [['none', 'بدون'], ['view', 'عرض فقط'], ['edit', 'عرض وتعديل وحذف']] },
  { key: 'alerts', label: 'التنبيهات', def: 'view', opts: [['none', 'بدون'], ['view', 'عرض']] },
  { key: 'tasks', label: 'المهام', def: 'own', opts: [['none', 'بدون'], ['own', 'مهامه هو فقط'], ['all', 'كل المهام (عرض وتعديل)']] }
];
let myPerms = {};
const permOf = (k) => (role === 'owner' ? 'owner' : (myPerms[k] ?? PERM_DEFS.find((d) => d.key === k)?.def ?? 'none'));
const DEFAULT_SETTINGS = { companyRate: 40, walletFeePct: 0 };
const PAGE_SIZE = 1000; // حد Supabase الافتراضي للصفوف في الطلب الواحد
const MAX_LOG_ROWS = 300;
const TABLE_NAMES = ['packages', 'distributors', 'sales', 'purchases', 'expenses'];

const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

/* ════════════════════════════════════════════════════════════
   أدوات مساعدة
   ════════════════════════════════════════════════════════════ */
const $ = (id) => document.getElementById(id);
const str = (v) => (v == null ? '' : String(v));
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const int1 = (v) => Math.max(1, parseInt(v, 10) || 1);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v);
const chunks = (arr, size) => { const out = []; for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size)); return out; };

const esc = (s) => str(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const moneyFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n) => `${moneyFmt.format(round2(n))} ₪`;

function newId(prefix) {
  const rnd = (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  return `${prefix}_${rnd}`;
}

// تاريخ اليوم حسب توقيت الجهاز (وليس UTC)
function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

let toastTimer = null;
function toast(msg, isError = false) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${isError ? 'toast-error' : 'toast-ok'}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), isError ? 7000 : 3500);
}

function setSyncBadge(text, mode = 'local') {
  const badge = $('dbSyncBadge');
  if (!badge) return;
  badge.textContent = text;
  badge.className = 'sync ' + mode;
}

/* ════════════════════════════════════════════════════════════
   مخطط البيانات: تنظيف وتحقق + تحويل من/إلى Supabase
   ════════════════════════════════════════════════════════════ */
const SCHEMA = {
  packages: {
    norm: (p) => ({
      id: str(p.id) || newId('pkg'),
      type: p.type === 'broadband' ? 'broadband' : 'hotspot',
      name: str(p.name).trim(),
      price: round2(num(p.price)),
      basePrice: round2(num(p.basePrice, num(p.price)))
    }),
    valid: (r) => r.id && r.name,
    toDb: (p) => ({ id: p.id, type: p.type, name: p.name, price: p.price, base_price: p.basePrice }),
    fromDb: (r) => ({ id: r.id, type: r.type, name: r.name, price: r.price, basePrice: r.base_price })
  },
  distributors: {
    norm: (d) => ({ id: str(d.id) || newId('d'), name: str(d.name).trim(), commission: clamp(num(d.commission), 0, 100) }),
    valid: (r) => r.id && r.name,
    toDb: (d) => ({ id: d.id, name: d.name, commission: d.commission }),
    fromDb: (r) => ({ id: r.id, name: r.name, commission: r.commission })
  },
  sales: {
    norm: (s) => {
      const paidAt = str(s.paidAt).slice(0, 10);
      return {
        id: str(s.id) || newId('s'),
        date: str(s.date).slice(0, 10),
        packageId: str(s.packageId),
        packageName: str(s.packageName),
        qty: int1(s.qty),
        channel: s.channel === 'distributor' ? 'distributor' : 'wallet',
        distributorId: s.distributorId ? str(s.distributorId) : null,
        paidStatus: s.paidStatus === 'unpaid' ? 'unpaid' : 'paid',
        amount: round2(num(s.amount)),
        commissionAmount: round2(num(s.commissionAmount)),
        companyCost: round2(num(s.companyCost)),
        customerName: str(s.customerName).trim(),
        customerPhone: str(s.customerPhone).trim(),
        paidAt: isDate(paidAt) ? paidAt : null
      };
    },
    valid: (r) => r.id && isDate(r.date),
    toDb: (s) => ({
      id: s.id, date: s.date, package_id: s.packageId, package_name: s.packageName, qty: s.qty,
      channel: s.channel, distributor_id: s.distributorId, paid_status: s.paidStatus,
      amount: s.amount, commission_amount: s.commissionAmount, company_cost: s.companyCost,
      customer_name: s.customerName, customer_phone: s.customerPhone, paid_at: s.paidAt
    }),
    fromDb: (r) => ({
      id: r.id, date: r.date, packageId: r.package_id, packageName: r.package_name, qty: r.qty,
      channel: r.channel, distributorId: r.distributor_id, paidStatus: r.paid_status,
      amount: r.amount, commissionAmount: r.commission_amount, companyCost: r.company_cost,
      customerName: r.customer_name, customerPhone: r.customer_phone, paidAt: r.paid_at
    })
  },
  purchases: {
    norm: (p) => ({
      id: str(p.id) || newId('p'),
      date: str(p.date).slice(0, 10),
      packageId: str(p.packageId),
      packageName: str(p.packageName),
      qty: int1(p.qty),
      amount: round2(num(p.amount))
    }),
    valid: (r) => r.id && isDate(r.date),
    toDb: (p) => ({ id: p.id, date: p.date, package_id: p.packageId, package_name: p.packageName, qty: p.qty, amount: p.amount }),
    fromDb: (r) => ({ id: r.id, date: r.date, packageId: r.package_id, packageName: r.package_name, qty: r.qty, amount: r.amount })
  },
  expenses: {
    norm: (e) => ({
      id: str(e.id) || newId('e'),
      date: str(e.date).slice(0, 10),
      category: str(e.category).trim(),
      note: str(e.note).trim(),
      amount: round2(num(e.amount))
    }),
    valid: (r) => r.id && isDate(r.date),
    toDb: (e) => ({ id: e.id, date: e.date, category: e.category, note: e.note, amount: e.amount }),
    fromDb: (r) => ({ id: r.id, date: r.date, category: r.category, note: r.note, amount: r.amount })
  }
};

function normalizeList(table, arr) {
  const t = SCHEMA[table];
  return (Array.isArray(arr) ? arr : []).filter((x) => x && typeof x === 'object').map(t.norm).filter(t.valid);
}

function normalizeState(raw) {
  const c = raw && typeof raw === 'object' && raw.data && typeof raw.data === 'object' ? raw.data : raw;
  if (!c || typeof c !== 'object' || !Array.isArray(c.packages)) return null;
  const out = { settings: { ...DEFAULT_SETTINGS } };
  TABLE_NAMES.forEach((t) => { out[t] = normalizeList(t, c[t]); });
  if (c.settings && typeof c.settings === 'object') {
    out.settings.companyRate = clamp(num(c.settings.companyRate, DEFAULT_SETTINGS.companyRate), 0, 100);
    out.settings.walletFeePct = clamp(num(c.settings.walletFeePct, DEFAULT_SETTINGS.walletFeePct), 0, 100);
  }
  return out;
}

function defaultCatalog() {
  return {
    packages: [
      { id: 'hp_1', type: 'hotspot', name: 'بطاقة يومي 2 ميغا', price: 2, basePrice: 2 },
      { id: 'hp_2', type: 'hotspot', name: 'بطاقة شهري 2 ميغا', price: 70, basePrice: 49 },
      { id: 'bb_1', type: 'broadband', name: 'شهري منزلي 4 ميغا', price: 150, basePrice: 59 }
    ],
    distributors: [
      { id: 'd1', name: 'نقطة بيع المركز', commission: 10 },
      { id: 'd2', name: 'مكتبة النور', commission: 10 }
    ]
  };
}

const freshState = () => ({
  ...defaultCatalog(),
  sales: [], purchases: [], expenses: [],
  settings: { ...DEFAULT_SETTINGS },
  mode: 'owner',         // owner | employee: نوع البيانات المخزّنة على هذا الجهاز
  stock: {},             // للموظف: المتاح من كل باقة (يأتي جاهزاً من الخادم)
  recent: [],            // للموظف: آخر عملياته على هذا الجهاز
  outbox: [],            // تغييرات محلية لم تصل للسحابة بعد
  fullPushPending: false // رفع كامل مطلوب (بعد استيراد/تصفير)
});

let state = freshState();

function exportableData() {
  const { packages, distributors, sales, purchases, expenses, settings } = state;
  return { packages, distributors, sales, purchases, expenses, settings };
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (_) {
    toast('تعذر الحفظ المحلي (قد تكون مساحة المتصفح ممتلئة). صدّر نسخة احتياطية الآن.', true);
    return false;
  }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const norm = normalizeState(parsed);
    if (!norm) return;
    const jobs = Array.isArray(parsed.outbox)
      ? parsed.outbox.filter((j) => j && SCHEMA[j.table] && (j.op === 'upsert' || j.op === 'delete' || j.op === 'insert'))
      : [];
    state = {
      ...freshState(), ...norm, outbox: jobs, fullPushPending: !!parsed.fullPushPending,
      mode: parsed.mode === 'employee' ? 'employee' : 'owner',
      stock: parsed.stock && typeof parsed.stock === 'object' ? parsed.stock : {},
      recent: Array.isArray(parsed.recent) ? parsed.recent.slice(0, 10) : []
    };
  } catch (_) { /* نبقي القيم الافتراضية */ }
}

/* ════════════════════════════════════════════════════════════
   المزامنة مع Supabase (طابور إرسال + سحب مُرقَّم)
   ════════════════════════════════════════════════════════════ */
let flushPromise = null;
let syncing = false;
let role = 'owner';  // يتحدد بعد تسجيل الدخول
let currentUserId = '';
let isAuthed = !db; // بدون Supabase يعمل التطبيق محلياً بدون تسجيل دخول
let lastSyncError = '';
let lastPullAt = 0;

function errText(err) {
  return (err && (err.message || err.details)) || String(err);
}

async function fetchAll(table, cols = '*', orderCol = 'id') {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await db.from(table).select(cols).order(orderCol).range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  return rows;
}

async function upsertRows(table, rows) {
  for (const part of chunks(rows.map(SCHEMA[table].toDb), 500)) {
    const { error } = await db.from(table).upsert(part);
    if (error) throw error;
  }
}

// رفع كامل آمن: نرفع كل الصفوف أولاً ثم نحذف الزائد فقط (لا حذف شامل قبل الإدخال)
async function pushFullState() {
  for (const table of TABLE_NAMES) {
    await upsertRows(table, state[table]);
    const keep = new Set(state[table].map((r) => r.id));
    const extra = (await fetchAll(table, 'id')).map((r) => r.id).filter((id) => !keep.has(id));
    for (const part of chunks(extra, 100)) {
      const { error } = await db.from(table).delete().in('id', part);
      if (error) throw error;
    }
  }
}

function jobAllowed(job) {
  return role === 'owner' || (job.op === 'insert' && (job.table === 'sales' || job.table === 'distributors'));
}

function runJob(job) {
  const row = job.op === 'delete' ? null : SCHEMA[job.table].toDb(job.payload);
  if (job.op === 'delete') return db.from(job.table).delete().eq('id', job.payload);
  if (job.op === 'insert') return db.from(job.table).insert(row);
  return db.from(job.table).upsert(row);
}

function dropRejected(job) {
  if (job.table === 'sales') {
    state.recent = state.recent.filter((r) => r.id !== job.payload.id);
    state.stock[job.payload.packageId] = (state.stock[job.payload.packageId] || 0) + job.payload.qty;
  } else {
    state.distributors = state.distributors.filter((d) => d.id !== job.payload.id);
  }
}

function flushOutbox() {
  if (!db || !isAuthed) return Promise.resolve(false);
  if (!flushPromise) flushPromise = doFlush().finally(() => { flushPromise = null; });
  return flushPromise;
}

async function doFlush() {
  try {
    if (state.fullPushPending && role === 'owner') {
      await pushFullState();
      state.fullPushPending = false;
      persist();
    }
    let i = 0;
    while (i < state.outbox.length) {
      const job = state.outbox[i];
      if (!jobAllowed(job)) { i++; continue; }
      const { error } = await runJob(job);
      if (error && !(job.op === 'insert' && error.code === '23505')) { // 23505: أُدخل مسبقاً (إعادة محاولة)
        if (role === 'employee' && /^(P0001|22|23|42501)/.test(error.code || '')) {
          // رفض نهائي من الخادم: نُسقط العملية حتى لا تعطّل الطابور ونُعلِم الموظف
          state.outbox.splice(i, 1);
          dropRejected(job);
          persist();
          renderAll();
          toast(`رفض الخادم العملية: ${errText(error)}`, true);
          continue;
        }
        throw error;
      }
      state.outbox.splice(i, 1);
      persist();
    }
    lastSyncError = '';
    setSyncBadge('متزامن', 'online');
    return true;
  } catch (err) {
    lastSyncError = errText(err);
    const pending = state.outbox.length;
    setSyncBadge(pending ? `بانتظار الإرسال (${pending})` : 'خطأ في الحفظ', 'error');
    console.error('Sync error:', err);
    if (/jwt expired|invalid jwt/i.test(lastSyncError)) {
      toast('انتهت الجلسة. سجّل الدخول من جديد (تغييراتك المحلية محفوظة).', true);
      db.auth.signOut();
    }
    return false;
  }
}

// الموظف يسحب فقط: الباقات (بدون سعر الأساس) + الموزعين + المتاح من المخزون
async function pullEmployeeData() {
  const [pk, di, st] = await Promise.all([
    fetchAll('packages_public'),
    fetchAll('distributors'),
    fetchAll('stock_levels', '*', 'package_id')
  ]);
  if (state.outbox.length) return; // تغيّر شيء محلياً أثناء السحب
  state.packages = normalizeList('packages', pk.map((r) => ({ id: r.id, type: r.type, name: r.name, price: r.price, basePrice: 0 })));
  state.distributors = normalizeList('distributors', di.map(SCHEMA.distributors.fromDb));
  state.stock = Object.fromEntries(st.map((r) => [r.package_id, Number(r.available) || 0]));
}

// إعدادات المحاسبة تُحفظ في السحابة (يحتاجها الخادم لحساب تكلفة مبيعات الموظف)
async function syncSettings() {
  const { data, error } = await db.from('app_settings').select('company_rate, wallet_fee_pct').eq('id', 1).maybeSingle();
  if (error) { console.warn('app_settings:', error); return; } // الجدول غير موجود قبل تشغيل security.sql
  if (data) {
    state.settings.companyRate = clamp(num(data.company_rate, DEFAULT_SETTINGS.companyRate), 0, 100);
    state.settings.walletFeePct = clamp(num(data.wallet_fee_pct, 0), 0, 100);
    $('settingsCompanyRate').value = state.settings.companyRate;
    $('settingsWalletFee').value = state.settings.walletFeePct;
  } else {
    await pushSettings();
  }
}

async function pushSettings() {
  const { error } = await db.from('app_settings').upsert({
    id: 1, company_rate: state.settings.companyRate, wallet_fee_pct: state.settings.walletFeePct
  });
  if (error) toast(`تم الحفظ محلياً لكن تعذر تحديث إعدادات السحابة: ${errText(error)}`, true);
}

async function syncFromSupabase(showToast = false) {
  if (!db) {
    setSyncBadge('محلي', 'local');
    if (showToast) toast('مكتبة Supabase غير محمّلة (تحقق من الاتصال بالإنترنت). البيانات تُحفظ محلياً.', true);
    return;
  }
  if (!isAuthed || syncing) return;
  syncing = true;
  lastPullAt = Date.now();
  setSyncBadge('جاري المزامنة...', 'local');
  try {
    if (!(await flushOutbox())) {
      if (showToast) toast(`لم تُسحب البيانات حتى لا تضيع تغييرات محلية غير مرسلة. السبب: ${lastSyncError}`, true);
      return;
    }

    if (role === 'employee') {
      await pullEmployeeData();
      persist();
      setSyncBadge('متزامن', 'online');
      renderAll();
      if (showToast) toast('تم تحديث الباقات والمخزون.');
      return;
    }

    const results = await Promise.all(TABLE_NAMES.map((t) => fetchAll(t)));
    const remote = {};
    TABLE_NAMES.forEach((t, i) => { remote[t] = normalizeList(t, results[i].map(SCHEMA[t].fromDb)); });

    // تغيّر شيء محلياً أثناء السحب: نؤجل التطبيق كي لا نكتب فوقه
    if (state.outbox.length) { flushOutbox(); return; }

    const txTables = ['sales', 'purchases', 'expenses'];
    const remoteHasTx = txTables.some((t) => remote[t].length);
    const localHasTx = txTables.some((t) => state[t].length);

    if (!remoteHasTx && localHasTx) {
      // السحابة فارغة وعندنا بيانات محلية: نرفعها بدل أن نمسحها
      await pushFullState();
    } else {
      txTables.forEach((t) => { state[t] = remote[t]; });
      for (const t of ['packages', 'distributors']) {
        if (remote[t].length) state[t] = remote[t];
        else if (state[t].length) await upsertRows(t, state[t]);
      }
    }

    await syncSettings();
    persist();
    setSyncBadge('متزامن', 'online');
    renderAll();
    if (showToast) toast('تمت مزامنة البيانات مع Supabase بنجاح.');
  } catch (err) {
    setSyncBadge('تعذر الاتصال', 'error');
    console.error('Sync error:', err);
    if (showToast) toast(`تعذرت المزامنة: ${errText(err)}`, true);
  } finally {
    syncing = false;
  }
}

/* ════════════════════════════════════════════════════════════
   تعديل البيانات (نقطة واحدة: محلياً ثم طابور السحابة)
   ════════════════════════════════════════════════════════════ */
function commit(table, op, rowOrId) {
  if (op === 'upsert') {
    const i = state[table].findIndex((r) => r.id === rowOrId.id);
    if (i >= 0) state[table][i] = rowOrId; else state[table].unshift(rowOrId);
  } else {
    state[table] = state[table].filter((r) => r.id !== rowOrId);
  }
  if (db) state.outbox.push({ table, op, payload: rowOrId });
  persist();
  renderAll();
  if (db) {
    flushOutbox().then((ok) => {
      if (!ok) toast(`تم الحفظ محلياً وسيُرسل للسحابة تلقائياً. السبب: ${lastSyncError}`, true);
    });
  }
}

// الموظف: إدراج فقط (بيع أو موزع)، بدون قراءة أو تعديل
function commitInsert(table, row) {
  if (table === 'sales') {
    state.stock[row.packageId] = (state.stock[row.packageId] || 0) - row.qty;
    state.recent.unshift({ id: row.id, date: row.date, packageName: row.packageName, qty: row.qty, amount: row.amount, paidStatus: row.paidStatus });
    state.recent = state.recent.slice(0, 10);
  } else {
    state.distributors.unshift(row);
  }
  state.outbox.push({ table, op: 'insert', payload: row });
  persist();
  renderAll();
  flushOutbox().then((ok) => {
    if (!ok) toast(`تم الحفظ على الجهاز وسيُرسل تلقائياً عند توفر الاتصال. السبب: ${lastSyncError}`, true);
  });
}

async function replaceAllData(data, okMsg) {
  state = { ...freshState(), ...data, outbox: [], fullPushPending: !!db };
  persist();
  renderAll();
  populatePackageDropdown();
  populatePurchasePackageDropdown();
  if (db) {
    const ok = await flushOutbox();
    if (!ok) {
      toast(`تم التنفيذ محلياً لكن تعذر تحديث السحابة وستُعاد المحاولة. السبب: ${lastSyncError}`, true);
      return;
    }
  }
  toast(okMsg);
}

/* ════════════════════════════════════════════════════════════
   الشريط الجانبي والتنقل
   ════════════════════════════════════════════════════════════ */
const SECTION_SUB = {
  overview: 'حالة الشبكة والمبيعات والأرباح', operations: 'تسجيل البيع والشراء والمصاريف', inventory: 'البطاقات المتاحة والديون المفتوحة',
  catalog: 'الباقات ونقاط البيع وإعدادات المحاسبة', logs: 'كل العمليات المسجّلة، والتصدير والاستيراد', users: 'حسابات الموظفين وما يستطيعون فتحه'
};
const sectionBtn = (name) => document.querySelector(`.nav-item[data-section="${name}"]`);
function switchSection(name) {
  document.querySelectorAll('.page-section').forEach((s) => s.classList.add('hidden'));
  document.querySelectorAll('.nav-item').forEach((b) => { b.classList.remove('active'); b.removeAttribute('aria-current'); });
  const sec = $(`section-${name}`);
  const btn = sectionBtn(name);
  if (sec) sec.classList.remove('hidden');
  if (btn) {
    btn.classList.add('active');
    btn.setAttribute('aria-current', 'page');
    $('currentSectionTitle').textContent = btn.dataset.title;
    $('currentSectionSub').textContent = SECTION_SUB[name] || '';
  }
  // حالة الشبكة في الصفحة الأولى للمستخدم، وفلتر الفترة حيث يؤثر فعلاً
  const first = name === (role === 'employee' ? 'operations' : 'overview');
  $('hello').classList.toggle('hidden', !first);
  $('netStrip').classList.toggle('away', !first);
  $('periodBar').classList.toggle('hidden', !['overview', 'logs'].includes(name));
  $('newOpBtn').classList.toggle('hidden', name === 'operations');
  SideNav.section(name);
  history.replaceState(null, '', '#' + name); // ليبقى القسم نفسه بعد إعادة التحميل، ولتعمل روابط الصفحات الأخرى
  window.scrollTo(0, 0);
  if (name === 'users' && role === 'owner') loadUsers();
}
window.addEventListener('hashchange', () => { const n = location.hash.slice(1); if (isAuthed && sectionBtn(n)) switchSection(n); });

/* ════════════════════════════════════════════════════════════
   الفلترة حسب الفترة
   ════════════════════════════════════════════════════════════ */
function handleFilterModeChange() {
  const mode = $('filterMode').value;
  $('dayFilterWrapper').classList.toggle('hidden', mode !== 'day');
  $('monthFilterWrapper').classList.toggle('hidden', mode !== 'month');
  renderAll();
}

// تُرجع دالة تقول هل التاريخ ضمن الفترة المختارة
function getPeriod() {
  const mode = $('filterMode').value;
  const day = $('filterDayInput').value;
  const month = $('filterMonthInput').value;
  const badge = $('activeReportBadge');
  if (mode === 'day' && day) { badge.textContent = `تقرير يوم: ${day}`; return (d) => d === day; }
  if (mode === 'month' && month) { badge.textContent = `تقرير شهر: ${month}`; return (d) => d.startsWith(month); }
  badge.textContent = 'يعرض حالياً: جميع السجلات المسجلة';
  return () => true;
}

/* ════════════════════════════════════════════════════════════
   المخزون
   ════════════════════════════════════════════════════════════ */
function getPackageStockInfo(pkgId) {
  if (role === 'employee') {
    const a = state.stock[pkgId] || 0;
    return { purchasedQty: a, soldQty: 0, availableQty: a };
  }
  const purchasedQty = state.purchases.filter((p) => p.packageId === pkgId).reduce((s, p) => s + p.qty, 0);
  const soldQty = state.sales.filter((s) => s.packageId === pkgId).reduce((s, x) => s + x.qty, 0);
  return { purchasedQty, soldQty, availableQty: purchasedQty - soldQty };
}

function getTotalAvailableStock() {
  return state.packages.reduce((sum, p) => sum + Math.max(0, getPackageStockInfo(p.id).availableQty), 0);
}

// الموظف لا يعرف التكلفة: يحسبها الخادم عند الإدراج
const companyCostFor = (pkg, qty) => (role === 'employee' ? 0 : round2(((pkg.basePrice || pkg.price) * qty * state.settings.companyRate) / 100));

function refreshSaleStockAvailabilityUI() {
  const pkgId = $('salePackageSelect').value;
  const qty = int1($('saleQty').value);
  const submitBtn = $('submitSaleBtn');
  const alertBox = $('noStockAlertBox');
  const alertText = $('noStockAlertText');
  const hintEl = $('saleStockStatusHint');

  if (!pkgId) {
    hintEl.textContent = '';
    submitBtn.disabled = true;
    alertBox.classList.remove('hidden');
    alertText.textContent = 'لا توجد باقة متاحة. أضف باقة واشترِ بطاقات أولاً.';
    return false;
  }

  const stock = getPackageStockInfo(pkgId);
  hintEl.textContent = role === 'employee'
    ? `المتاح من هذه الباقة: ${stock.availableQty} وحدة`
    : `المتاح من البطاقات المشتراة: ${stock.availableQty} وحدة (مشتراة: ${stock.purchasedQty} | مباعة: ${stock.soldQty})`;

  if (stock.availableQty <= 0) {
    hintEl.className = 'text-xs mt-1 font-bold text-rose-400';
    alertBox.classList.remove('hidden');
    alertText.textContent = 'لا توجد بطاقات مشتراة متاحة لهذه الباقة حالياً. لا يمكن إضافة عملية بيع قبل الشراء من الشركة.';
    submitBtn.disabled = true;
    return false;
  }
  if (qty > stock.availableQty) {
    hintEl.className = 'text-xs mt-1 font-bold text-amber-300';
    alertBox.classList.remove('hidden');
    alertText.textContent = `الكمية المطلوبة (${qty}) تتجاوز المتاح من البطاقات المشتراة (${stock.availableQty}).`;
    submitBtn.disabled = true;
    return false;
  }
  hintEl.className = 'text-xs mt-1 font-semibold text-emerald-400';
  alertBox.classList.add('hidden');
  submitBtn.disabled = false;
  return true;
}

/* ════════════════════════════════════════════════════════════
   نموذج البيع
   ════════════════════════════════════════════════════════════ */
function fillSalePackageOptions() {
  const sel = $('salePackageSelect');
  const prev = sel.value;
  const type = $('serviceType').value;
  sel.innerHTML = '';
  state.packages.filter((p) => p.type === type).forEach((p) => sel.add(new Option(`${p.name} — بيع ${p.price} ₪`, p.id)));
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  if (sel.value !== prev) calculateSaleTotal();
  refreshSaleStockAvailabilityUI();
}

function populatePackageDropdown() {
  fillSalePackageOptions();
  calculateSaleTotal();
}

function onSalePackageSelectChange() {
  calculateSaleTotal();
  refreshSaleStockAvailabilityUI();
}

function toggleDistributorSelect() {
  const isDist = $('saleChannel').value === 'distributor';
  $('distributorSelectDiv').classList.toggle('hidden', !isDist);
  $('subscriberFieldsBox').classList.toggle('hidden', isDist);
  calculateSaleTotal();
}

function currentSalePackage() {
  return state.packages.find((p) => p.id === $('salePackageSelect').value);
}

function calculateSaleTotal() {
  const pkg = currentSalePackage();
  const qty = int1($('saleQty').value);
  if (!pkg) {
    $('saleAmount').value = '0.00';
    updateNetProfitPreview();
    return;
  }
  const faceValue = pkg.price * qty;
  if ($('saleChannel').value === 'distributor') {
    const dist = state.distributors.find((d) => d.id === $('saleDistributor').value);
    const comm = (faceValue * (dist ? dist.commission : 0)) / 100;
    const net = faceValue - comm;
    $('bundleDistProfit').value = comm.toFixed(2);
    $('bundlePaidByDist').value = net.toFixed(2);
    $('saleAmount').value = net.toFixed(2);
  } else {
    $('saleAmount').value = faceValue.toFixed(2);
  }
  updateNetProfitPreview();
}

function onDistributorChange() { calculateSaleTotal(); }

function onDistributorProfitChange() {
  const pkg = currentSalePackage();
  const face = pkg ? pkg.price * int1($('saleQty').value) : 0;
  const comm = Math.max(0, num($('bundleDistProfit').value));
  const net = Math.max(0, face - comm);
  $('bundlePaidByDist').value = net.toFixed(2);
  $('saleAmount').value = net.toFixed(2);
  updateNetProfitPreview();
}

function onDistributorPaidChange() {
  const pkg = currentSalePackage();
  const face = pkg ? pkg.price * int1($('saleQty').value) : 0;
  const net = Math.max(0, num($('bundlePaidByDist').value));
  $('bundleDistProfit').value = Math.max(0, face - net).toFixed(2);
  $('saleAmount').value = net.toFixed(2);
  updateNetProfitPreview();
}

function updateNetProfitPreview() {
  const pkg = currentSalePackage();
  const qty = int1($('saleQty').value);
  const amt = num($('saleAmount').value);
  const isWallet = $('saleChannel').value !== 'distributor';
  const cost = pkg ? companyCostFor(pkg, qty) : 0;
  const fee = isWallet ? (amt * state.settings.walletFeePct) / 100 : 0;
  const profit = amt - cost - fee;
  let text = `تكلفة الشركة التقديرية: ${money(cost)}`;
  if (fee > 0) text += ` | رسوم المحفظة: ${money(fee)}`;
  text += ` | ربح محاسبي تقديري: ${money(profit)}`;
  $('saleNetProfitPreview').textContent = text;
}

function resetSaleForm() {
  const keepDate = $('saleDateInput').value;
  $('saleForm').reset();
  $('saleDateInput').value = keepDate || todayISO();
  populatePackageDropdown();
  toggleDistributorSelect();
}

/* ════════════════════════════════════════════════════════════
   نموذج الشراء
   ════════════════════════════════════════════════════════════ */
function fillPurchasePackageOptions() {
  const sel = $('purchasePackageSelect');
  const prev = sel.value;
  const type = $('purchaseServiceType').value;
  sel.innerHTML = '';
  state.packages.filter((p) => p.type === type).forEach((p) => sel.add(new Option(`${p.name} — أساس ${p.basePrice || p.price} ₪`, p.id)));
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
  if (sel.value !== prev) calculatePurchaseTotal();
}

function populatePurchasePackageDropdown() {
  fillPurchasePackageOptions();
  calculatePurchaseTotal();
}

function calculatePurchaseTotal() {
  const pkg = state.packages.find((p) => p.id === $('purchasePackageSelect').value);
  if (!pkg) { $('purchaseAmount').value = ''; return; }
  const qty = int1($('purchaseQty').value);
  const rate = num($('purchaseRate').value, state.settings.companyRate);
  $('purchaseAmount').value = round2(((pkg.basePrice || pkg.price) * qty * rate) / 100).toFixed(2);
}

/* ════════════════════════════════════════════════════════════
   الحسابات (دالة نقية قابلة للاختبار)
   ════════════════════════════════════════════════════════════ */
function calcMetrics(sales, cashSales, purchases, expenses) {
  const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
  const isDist = (s) => s.channel === 'distributor';
  const isUnpaid = (s) => s.paidStatus === 'unpaid';

  const gross = sum(sales, (s) => s.amount + s.commissionAmount);
  const grossDirect = sum(sales.filter((s) => !isDist(s)), (s) => s.amount + s.commissionAmount);
  const collectedDirect = sum(cashSales.filter((s) => !isDist(s)), (s) => s.amount);
  const collectedDist = sum(cashSales.filter(isDist), (s) => s.amount);
  const collected = collectedDirect + collectedDist;
  const debtsSub = sales.filter((s) => isUnpaid(s) && !isDist(s));
  const debtsDist = sales.filter((s) => isUnpaid(s) && isDist(s));
  const cost = sum(sales, (s) => s.companyCost);
  const commissions = sum(sales, (s) => s.commissionAmount);
  const walletFees = (collectedDirect * state.settings.walletFeePct) / 100;
  const opExpenses = sum(expenses, (e) => e.amount);
  const purchasesPaid = sum(purchases, (p) => p.amount);

  return {
    gross, grossDirect, grossDist: gross - grossDirect,
    collected, collectedDirect, collectedDist,
    debtsSub, debtsDist,
    debtsSubTotal: sum(debtsSub, (s) => s.amount),
    debtsDistTotal: sum(debtsDist, (s) => s.amount),
    cost, commissions, walletFees, opExpenses, purchasesPaid,
    netProfit: gross - commissions - cost - walletFees - opExpenses,
    netCash: collected - walletFees - purchasesPaid - opExpenses
  };
}

function metricsForPeriod(inPeriod) {
  return calcMetrics(
    state.sales.filter((s) => inPeriod(s.date)),
    state.sales.filter((s) => s.paidStatus !== 'unpaid' && inPeriod(s.paidAt || s.date)),
    state.purchases.filter((p) => inPeriod(p.date)),
    state.expenses.filter((e) => inPeriod(e.date))
  );
}

/* ════════════════════════════════════════════════════════════
   العرض
   ════════════════════════════════════════════════════════════ */
function renderForms() {
  const distSel = $('saleDistributor');
  const prevDist = distSel.value;
  distSel.innerHTML = '';
  state.distributors.forEach((d) => distSel.add(new Option(`${d.name} (${d.commission}%)`, d.id)));
  if (prevDist && state.distributors.some((d) => d.id === prevDist)) distSel.value = prevDist;
  fillSalePackageOptions();
  fillPurchasePackageOptions();
}

function renderKpis() {
  const inPeriod = getPeriod();
  const m = metricsForPeriod(inPeriod);
  const set = (id, v) => { $(id).textContent = v; };

  set('companyRateLabel', state.settings.companyRate);
  set('grossSalesKpi', money(m.gross));
  set('grossSalesBreakdown', `مباشر/إلكتروني: ${money(m.grossDirect)} | موزعين: ${money(m.grossDist)}`);
  set('totalRevenue', money(m.collected));
  set('revenueSplit', `مباشر/إلكتروني: ${money(m.collectedDirect)} | موزعين: ${money(m.collectedDist)}`);
  set('subscriberDebtsKpi', money(m.debtsSubTotal));
  set('subscriberDebtsCount', `${m.debtsSub.length} اشتراك / عملية ذمة`);
  set('distributorDebtsKpi', money(m.debtsDistTotal));
  set('distributorDebtsCount', `${m.debtsDist.length} حزمة موزع غير مسددة`);
  set('accruedCompanyCostKpi', money(m.cost));
  set('walletFeesKpi', money(m.walletFees));
  set('distributorCommissionsKpi', money(m.commissions));
  set('paidExpensesKpi', money(m.opExpenses + m.purchasesPaid));
  set('paidExpensesBreakdown', `تشغيل: ${money(m.opExpenses)} | شراء: ${money(m.purchasesPaid)}`);
  set('netProfit', money(m.netProfit));
  set('profitMargin', `هامش الربح: ${m.gross > 0 ? ((m.netProfit / m.gross) * 100).toFixed(1) : '0.0'}%`);
  set('netCashFlowKpi', money(m.netCash));

  const wPct = m.collected > 0 ? (m.collectedDirect / m.collected) * 100 : 0;
  const dPct = m.collected > 0 ? (m.collectedDist / m.collected) * 100 : 0;
  set('walletPct', `${wPct.toFixed(1)}%`);
  set('distPct', `${dPct.toFixed(1)}%`);
  set('walletChannelSub', money(m.collectedDirect));
  set('distChannelSub', money(m.collectedDist));
  $('walletBar').style.width = `${wPct}%`;
  $('distBar').style.width = `${dPct}%`;

  set('sidebarAvailableStock', `${getTotalAvailableStock()} وحدة`);
  set('sidebarSubscriberDebts', money(m.debtsSubTotal));
}

function renderMonthly() {
  const dates = [
    ...state.sales.map((s) => s.date),
    ...state.sales.map((s) => s.paidAt).filter(Boolean),
    ...state.purchases.map((p) => p.date),
    ...state.expenses.map((e) => e.date)
  ];
  const months = [...new Set(dates.map((d) => d.slice(0, 7)))].sort().reverse().slice(0, 7);
  const body = $('monthlyCompareBody');

  if (!months.length) {
    body.innerHTML = '<tr><td colspan="7" class="text-center text-slate-500 py-4">لا توجد بيانات بعد.</td></tr>';
    return;
  }

  const rows = months.map((mo) => ({ mo, m: metricsForPeriod((d) => d.startsWith(mo)) }));
  body.innerHTML = rows.slice(0, 6).map((row, i) => {
    const prev = rows[i + 1];
    let delta = '<span class="text-slate-500">—</span>';
    if (prev && prev.m.netProfit !== 0) {
      const pct = ((row.m.netProfit - prev.m.netProfit) / Math.abs(prev.m.netProfit)) * 100;
      const up = pct >= 0;
      delta = `<span class="font-mono ${up ? 'text-emerald-400' : 'text-rose-400'}">${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%</span>`;
    }
    const m = row.m;
    return `<tr>
      <td class="font-mono">${esc(row.mo)}</td>
      <td class="font-mono">${money(m.gross)}</td>
      <td class="font-mono text-emerald-400">${money(m.collected)}</td>
      <td class="font-mono text-rose-300">${money(m.cost + m.commissions + m.walletFees)}</td>
      <td class="font-mono text-rose-300">${money(m.opExpenses)}</td>
      <td class="font-mono font-bold ${m.netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${money(m.netProfit)}</td>
      <td>${delta}</td>
    </tr>`;
  }).join('');
}

function renderStock() {
  const grid = $('stockOverviewGrid');
  grid.innerHTML = '';
  state.packages.forEach((pkg) => {
    const info = getPackageStockInfo(pkg.id);
    const box = document.createElement('div');
    box.className = 'bg-slate-950/80 border border-slate-800 rounded-xl p-3.5 space-y-1';
    box.innerHTML = `
      <div class="text-xs font-bold text-white">${esc(pkg.name)}</div>
      <div class="text-xs text-slate-400">مشتراة: <span class="font-mono text-sky-300">${info.purchasedQty}</span> | مباعة: <span class="font-mono text-amber-300">${info.soldQty}</span></div>
      <div class="text-xs font-bold ${info.availableQty > 0 ? 'text-emerald-400' : 'text-rose-400'}">متاح للبيع: ${info.availableQty} وحدة</div>`;
    grid.appendChild(box);
  });
}

const distName = (id) => (state.distributors.find((d) => d.id === id) || {}).name || 'موزع محذوف';

function renderDebts() {
  const open = state.sales.filter((s) => s.paidStatus === 'unpaid').sort((a, b) => a.date.localeCompare(b.date));
  $('openDebtsTotal').textContent = money(open.reduce((t, s) => t + s.amount, 0));
  const list = $('openDebtsList');
  if (!open.length) {
    list.innerHTML = '<li class="text-slate-500 text-center py-4">لا توجد ذمم مفتوحة.</li>';
    return;
  }
  list.innerHTML = open.map((s) => {
    const who = s.channel === 'distributor'
      ? `موزع: ${distName(s.distributorId)}`
      : `${s.customerName || 'مشترك بدون اسم'}${s.customerPhone ? ' — ' + s.customerPhone : ''}`;
    return `<li class="log-item">
      <span class="space-y-1">
        <span class="block font-semibold text-slate-200">${esc(who)}</span>
        <span class="block text-slate-400">${esc(s.packageName)} (×${s.qty}) — <span class="font-mono">${esc(s.date)}</span></span>
      </span>
      <span class="log-actions">
        <span class="font-mono font-bold text-rose-300">${money(s.amount)}</span>
        <button type="button" class="btn-sm btn-ok" data-action="settle" data-id="${esc(s.id)}">تسديد</button>
      </span>
    </li>`;
  }).join('');
}

function renderLogs() {
  const logsEl = $('combinedLogsList');
  const entries = [
    ...state.sales.map((s) => {
      const channel = s.channel === 'distributor'
        ? `<span class="badge badge-info">موزع: ${esc(distName(s.distributorId))}</span>`
        : `<span class="badge badge-info">إلكتروني/مباشر${s.customerName ? ': ' + esc(s.customerName) : ''}</span>`;
      const debt = s.paidStatus === 'unpaid' ? ' <span class="badge badge-warn">ذمة</span>' : '';
      return { date: s.date, table: 'sales', id: s.id, cls: 'text-emerald-400',
        html: `بيع: ${esc(s.packageName)} (×${s.qty}) — ${money(s.amount)} ${channel}${debt}` };
    }),
    ...state.purchases.map((p) => ({ date: p.date, table: 'purchases', id: p.id, cls: 'text-sky-400',
      html: `شراء من الشركة: ${esc(p.packageName)} (×${p.qty}) — -${money(p.amount)}` })),
    ...state.expenses.map((e) => ({ date: e.date, table: 'expenses', id: e.id, cls: 'text-rose-400',
      html: `مصروف [${esc(e.category)}]: ${esc(e.note)} — -${money(e.amount)}` }))
  ].sort((a, b) => b.date.localeCompare(a.date));

  if (!entries.length) {
    logsEl.innerHTML = '<li class="text-slate-500 text-center py-4">لا توجد سجلات في هذه الفترة.</li>';
    return;
  }

  const inPeriod = getPeriod();
  const visible = entries.filter((e) => inPeriod(e.date));
  if (!visible.length) {
    logsEl.innerHTML = '<li class="text-slate-500 text-center py-4">لا توجد سجلات في هذه الفترة.</li>';
    return;
  }
  const shown = visible.slice(0, MAX_LOG_ROWS);
  logsEl.innerHTML = shown.map((it) => `<li class="log-item">
      <span class="${it.cls} font-semibold">${it.html}</span>
      <span class="log-actions">
        <span class="font-mono text-slate-400 whitespace-nowrap">${esc(it.date)}</span>
        <button type="button" class="btn-icon" data-action="delete" data-table="${it.table}" data-id="${esc(it.id)}" aria-label="حذف السجل" title="حذف السجل">حذف</button>
      </span>
    </li>`).join('');
  if (visible.length > shown.length) {
    logsEl.insertAdjacentHTML('beforeend', `<li class="text-slate-500 text-center py-2">يعرض أحدث ${MAX_LOG_ROWS} سجل من أصل ${visible.length}. استخدم فلتر الفترة لتضييق النتائج.</li>`);
  }
}

function renderCatalog() {
  const typeLabel = { hotspot: 'هوتسبوت', broadband: 'برودباند' };
  $('packagesList').innerHTML = state.packages.length ? state.packages.map((p) => `<li class="log-item">
      <span class="font-semibold text-slate-200">${esc(p.name)} <span class="badge badge-info">${typeLabel[p.type]}</span></span>
      <span class="log-actions">
        <span class="font-mono text-slate-400">بيع ${money(p.price)} | أساس ${money(p.basePrice)}</span>
        <button type="button" class="btn-icon" data-action="delete" data-table="packages" data-id="${esc(p.id)}" aria-label="حذف الباقة" title="حذف الباقة">🗑️</button>
      </span>
    </li>`).join('') : '<li class="text-slate-500 text-center py-3">لا توجد باقات.</li>';

  $('distributorsList').innerHTML = state.distributors.length ? state.distributors.map((d) => `<li class="log-item">
      <span class="font-semibold text-slate-200">${esc(d.name)}</span>
      <span class="log-actions">
        <span class="font-mono text-slate-400">عمولة ${d.commission}%</span>
        <button type="button" class="btn-icon" data-action="delete" data-table="distributors" data-id="${esc(d.id)}" aria-label="حذف الموزع" title="حذف الموزع">🗑️</button>
      </span>
    </li>`).join('') : '<li class="text-slate-500 text-center py-3">لا يوجد موزعون.</li>';
}

function renderRecent() {
  const pending = state.outbox.length;
  const items = state.recent.map((r) => `<li class="log-item">
      <span class="font-semibold text-emerald-400">${esc(r.packageName)} (×${num(r.qty)}) — ${money(num(r.amount))}${r.paidStatus === 'unpaid' ? ' <span class="badge badge-warn">ذمة</span>' : ''}</span>
      <span class="font-mono text-slate-400 whitespace-nowrap">${esc(r.date)}</span>
    </li>`).join('');
  $('recentEntriesList').innerHTML = (items || '<li class="text-slate-500 text-center py-3">لا توجد عمليات بعد.</li>')
    + (pending ? `<li class="text-amber-300 text-center py-2">${pending} عملية بانتظار الإرسال للسحابة.</li>` : '');
}

function renderAll() {
  renderForms();
  if (role === 'employee') { renderRecent(); return; }
  renderKpis();
  renderMonthly();
  renderStock();
  renderDebts();
  renderLogs();
  renderCatalog();
}

/* ════════════════════════════════════════════════════════════
   الإجراءات: تسديد، حذف
   ════════════════════════════════════════════════════════════ */
function settleSale(id) {
  const s = state.sales.find((x) => x.id === id);
  if (!s) return;
  if (!confirm(`تأكيد استلام ${money(s.amount)} وتسجيلها كمسددة اليوم؟`)) return;
  commit('sales', 'upsert', { ...s, paidStatus: 'paid', paidAt: todayISO() });
  toast('تم تسجيل التسديد.');
}

function deleteRecord(table, id) {
  if (table === 'packages' && (state.sales.some((s) => s.packageId === id) || state.purchases.some((p) => p.packageId === id))) {
    toast('لا يمكن حذف باقة لها مبيعات أو مشتريات مسجلة.', true);
    return;
  }
  if (table === 'distributors' && state.sales.some((s) => s.distributorId === id)) {
    toast('لا يمكن حذف موزع لديه مبيعات مسجلة.', true);
    return;
  }
  if (!confirm('هل تريد حذف هذا السجل نهائياً؟')) return;
  commit(table, 'delete', id);
  toast('تم الحذف.');
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, table, id, role: newRole } = btn.dataset;
  if (action === 'settle') settleSale(id);
  else if (action === 'delete') deleteRecord(table, id);
  else if (action === 'user-role') userAction('role', id, newRole);
  else if (action === 'user-perms') openPermsDialog(id);
  else if (action === 'my-pass') SideNav.account();
  else if (action === 'user-reset') userAction('reset', id);
  else if (action === 'user-delete') userAction('delete', id);
});

/* ════════════════════════════════════════════════════════════
   النماذج
   ════════════════════════════════════════════════════════════ */
$('saleForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!refreshSaleStockAvailabilityUI()) { toast('لا يمكن تسجيل البيع: المخزون غير كافٍ.', true); return; }
  const pkg = currentSalePackage();
  if (!pkg) return;

  const qty = int1($('saleQty').value);
  const isDist = $('saleChannel').value === 'distributor';
  const distributorId = isDist ? $('saleDistributor').value : '';
  if (isDist && !distributorId) { toast('اختر الموزع أولاً (أضف موزعاً من قسم الباقات والموزعون).', true); return; }

  const paidStatus = isDist ? $('bundlePaidStatus').value : $('subscriberPaidStatus').value;
  const amount = round2(num($('saleAmount').value));
  const commissionAmount = isDist ? round2(num($('bundleDistProfit').value)) : 0;
  const customerName = isDist ? '' : $('subscriberNameInput').value.trim();
  const customerPhone = isDist ? '' : $('subscriberPhoneInput').value.trim();

  if (amount < 0 || commissionAmount < 0) { toast('القيم لا يمكن أن تكون سالبة.', true); return; }
  if (!isDist && paidStatus === 'unpaid' && !customerName) { toast('أدخل اسم المشترك لتسجيل الذمة.', true); return; }

  const date = $('saleDateInput').value || todayISO();
  const row = SCHEMA.sales.norm({
    id: newId('s'), date, packageId: pkg.id, packageName: pkg.name, qty,
    channel: isDist ? 'distributor' : 'wallet',
    distributorId: isDist ? distributorId : null,
    paidStatus, amount, commissionAmount,
    companyCost: companyCostFor(pkg, qty),
    customerName, customerPhone,
    paidAt: paidStatus === 'paid' ? date : null
  });

  if (role === 'employee') commitInsert('sales', row); else commit('sales', 'upsert', row);
  resetSaleForm();
  toast('تم حفظ عملية البيع.');
});

$('purchaseForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const pkg = state.packages.find((p) => p.id === $('purchasePackageSelect').value);
  if (!pkg) { toast('اختر باقة أولاً.', true); return; }
  const amount = round2(num($('purchaseAmount').value));
  if (amount < 0) { toast('المبلغ لا يمكن أن يكون سالباً.', true); return; }

  const keepDate = $('purchaseDateInput').value || todayISO();
  const row = SCHEMA.purchases.norm({
    id: newId('p'), date: keepDate, packageId: pkg.id, packageName: pkg.name,
    qty: int1($('purchaseQty').value), amount
  });
  commit('purchases', 'upsert', row);

  $('purchaseForm').reset();
  $('purchaseDateInput').value = keepDate;
  $('purchaseQty').value = 100;
  $('purchaseRate').value = state.settings.companyRate;
  populatePurchasePackageDropdown();
  toast('تمت إضافة الشراء للمخزون.');
});

$('expenseForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const category = $('expenseCategory').value.trim();
  const amount = round2(num($('expenseAmount').value));
  if (!category) { toast('أدخل بند المصروف.', true); return; }
  if (amount <= 0) { toast('أدخل مبلغاً أكبر من صفر.', true); return; }

  const keepDate = $('expenseDateInput').value || todayISO();
  commit('expenses', 'upsert', SCHEMA.expenses.norm({
    id: newId('e'), date: keepDate, category, note: $('expenseNote').value.trim(), amount
  }));
  $('expenseForm').reset();
  $('expenseDateInput').value = keepDate;
  toast('تم حفظ المصروف.');
});

$('packageForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('newPkgName').value.trim();
  const price = round2(num($('newPkgPrice').value));
  const basePrice = round2(num($('newPkgBasePrice').value, price));
  if (!name || price <= 0) { toast('أدخل اسم الباقة وسعر بيع أكبر من صفر.', true); return; }
  commit('packages', 'upsert', SCHEMA.packages.norm({ id: newId('pkg'), type: $('newPkgType').value, name, price, basePrice }));
  $('packageForm').reset();
  toast('تمت إضافة الباقة.');
});

function bindDistributorForm(formId, nameId, commissionId) {
  $(formId).addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $(nameId).value.trim();
    const commission = num($(commissionId).value);
    if (!name) return;
    if (commission < 0 || commission > 100) { toast('العمولة يجب أن تكون بين 0 و 100.', true); return; }
    const row = SCHEMA.distributors.norm({ id: newId('d'), name, commission });
    if (role === 'employee') commitInsert('distributors', row); else commit('distributors', 'upsert', row);
    $(formId).reset();
    $(commissionId).value = 10;
    toast('تمت إضافة الموزع.');
  });
}
bindDistributorForm('distForm', 'distName', 'distCommission');
bindDistributorForm('quickDistForm', 'quickDistName', 'quickDistCommission');

$('settingsForm').addEventListener('submit', (e) => {
  e.preventDefault();
  state.settings.companyRate = clamp(num($('settingsCompanyRate').value, DEFAULT_SETTINGS.companyRate), 0, 100);
  state.settings.walletFeePct = clamp(num($('settingsWalletFee').value, 0), 0, 100);
  persist();
  if (db) pushSettings();
  $('purchaseRate').value = state.settings.companyRate;
  renderAll();
  calculatePurchaseTotal();
  updateNetProfitPreview();
  toast('تم حفظ الإعدادات.');
});

/* ════════════════════════════════════════════════════════════
   النسخ الاحتياطي
   ════════════════════════════════════════════════════════════ */
function refreshSafetyButtonVisibility() {
  const btn = $('restoreSafetyBtn');
  if (!btn) return;
  let has = false;
  try { has = !!localStorage.getItem(SAFETY_KEY); } catch (_) { /* تجاهل */ }
  btn.classList.toggle('hidden', !has);
}

function saveSafetySnapshot() {
  try {
    localStorage.setItem(SAFETY_KEY, JSON.stringify({ savedAt: new Date().toISOString(), data: exportableData() }));
    refreshSafetyButtonVisibility();
    return true;
  } catch (_) {
    return false;
  }
}

function exportBackupJSON() {
  const payload = {
    app: 'NetworkSalesManager',
    version: 2,
    exportedAt: new Date().toISOString(),
    counts: Object.fromEntries(TABLE_NAMES.map((t) => [t, state[t].length])),
    data: exportableData()
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `network_backup_${todayISO()}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('تم تصدير النسخة الاحتياطية بنجاح.');
}

function handleBackupFileImport(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    let parsed;
    try { parsed = JSON.parse(e.target.result); } catch (_) {
      toast('فشل الاستيراد: الملف ليس بصيغة JSON صالحة.', true);
      return;
    }
    const imported = normalizeState(parsed);
    if (!imported) { toast('فشل الاستيراد: بنية ملف النسخة الاحتياطية غير متوافقة.', true); return; }

    const msg = `سيتم استبدال البيانات الحالية (محلياً وفي السحابة) بالنسخة المستوردة:\n`
      + `${imported.sales.length} مبيعات، ${imported.purchases.length} مشتريات، ${imported.expenses.length} مصاريف.\nهل تريد المتابعة؟`;
    if (!confirm(msg)) return;
    if (!saveSafetySnapshot()) { toast('تعذر حفظ نسخة أمان قبل الاستيراد؛ تم إلغاء العملية.', true); return; }

    await replaceAllData(imported, 'تم استيراد النسخة الاحتياطية، وحُفظت نسخة أمان للبيانات السابقة.');
  };
  reader.readAsText(file, 'utf-8');
}

async function restoreSafetySnapshot() {
  let raw = null;
  try { raw = localStorage.getItem(SAFETY_KEY); } catch (_) { /* تجاهل */ }
  if (!raw) { toast('لا توجد نسخة أمان محفوظة للاستعادة.', true); return; }
  let restored = null;
  try { restored = normalizeState(JSON.parse(raw)); } catch (_) { /* تجاهل */ }
  if (!restored) { toast('نسخة الأمان المحفوظة تالفة.', true); return; }
  if (!confirm('هل تريد استعادة نسخة الأمان السابقة؟ سيتم استبدال البيانات الحالية.')) return;
  await replaceAllData(restored, 'تمت استعادة نسخة الأمان السابقة.');
}

async function resetAllData() {
  const answer = prompt('سيتم حذف كل المبيعات والمشتريات والمصاريف (محلياً وفي السحابة) والعودة للبيانات الافتراضية.\nللتأكيد اكتب كلمة: تصفير');
  if (answer === null) return;
  if (answer.trim() !== 'تصفير') { toast('لم يتم التصفير: الكلمة غير مطابقة.', true); return; }
  saveSafetySnapshot();
  await replaceAllData({}, 'تم تصفير البيانات. يمكنك التراجع عبر زر استعادة نسخة الأمان.');
}

/* ════════════════════════════════════════════════════════════
   التشغيل
   ════════════════════════════════════════════════════════════ */
loadState();
refreshSafetyButtonVisibility();

const today = todayISO();
$('filterDayInput').value = today;
$('filterMonthInput').value = today.slice(0, 7);
$('saleDateInput').value = today;
$('purchaseDateInput').value = today;
$('expenseDateInput').value = today;
$('settingsCompanyRate').value = state.settings.companyRate;
$('settingsWalletFee').value = state.settings.walletFeePct;
$('purchaseRate').value = state.settings.companyRate;

if (!db) { // بدون سحابة: وضع محلي بصلاحية المدير. مع السحابة يُعرض كل شيء بعد معرفة الدور
  renderAll();
  populatePackageDropdown();
  populatePurchasePackageDropdown();
  toggleDistributorSelect();
}

/* ════════════════════════════════════════════════════════════
   تسجيل الدخول (Supabase Auth)
   ════════════════════════════════════════════════════════════ */
/* ════════════════════════════════════════════════════════════
   إدارة المستخدمين (للمدير): عبر دالة manage-users على الخادم
   ════════════════════════════════════════════════════════════ */
let usersCache = [];

async function usersApi(action, payload = {}) {
  const { data, error } = await db.functions.invoke(USERS_FUNCTION, { body: { action, ...payload } });
  if (error) {
    console.error('manage-users error:', error);
    let msg = errText(error);
    try {
      if (error.context && typeof error.context.json === 'function') {
        const j = await error.context.json();
        if (j && j.error) msg = j.error;
      }
    } catch (_) { /* نبقي الرسالة الأصلية */ }
    throw new Error(msg);
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

function friendlyUsersError(err) {
  const m = errText(err);
  if (/Requested function was not found|Failed to send a request|FunctionsFetchError/i.test(m)) {
    return 'تعذر الاتصال بدالة manage-users. إما أنها غير منشورة أو اسمها مختلف، أو أن خيار Verify JWT ما زال مفعّلاً في إعداداتها. (افتح F12 ← Network وانظر حالة الطلب)';
  }
  return m;
}

function generatePassword(len = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; // بدون أحرف متشابهة
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => chars[n % chars.length]).join('');
}

function permLevelLabel(d, v) { return (d.opts.find((o) => o[0] === v) || [0, v])[1]; }
function permSummary(perms) {
  return PERM_DEFS.map((d) => `${d.label}: ${permLevelLabel(d, (perms || {})[d.key] ?? d.def)}`).join(' • ');
}
function permGridHtml(prefix, perms) {
  return PERM_DEFS.map((d) => {
    const cur = (perms || {})[d.key] ?? d.def;
    return `<label class="block text-xs text-slate-300 mb-1 mt-2" for="${prefix}${d.key}">${d.label}</label>
      <select id="${prefix}${d.key}" class="w-full rounded-xl px-3 py-2 text-xs">${d.opts.map((o) => `<option value="${o[0]}"${o[0] === cur ? ' selected' : ''}>${o[1]}</option>`).join('')}</select>`;
  }).join('');
}
const readPermGrid = (prefix) => Object.fromEntries(PERM_DEFS.map((d) => [d.key, $(prefix + d.key).value]));

function renderUsers() {
  const list = $('usersList');
  if (!usersCache.length) {
    list.innerHTML = '<li class="text-slate-500 text-center py-4">لا يوجد مستخدمون.</li>';
    return;
  }
  const roleBadge = { owner: '<span class="badge badge-info">مدير</span>', employee: '<span class="badge badge-warn">موظف</span>' };
  list.innerHTML = usersCache.map((u) => {
    const self = u.id === currentUserId;
    const badge = roleBadge[u.role] || '<span class="badge">بدون صلاحية</span>';
    const last = (u.last_sign_in_at || '').slice(0, 10) || 'لم يسجّل دخولاً';
    const other = u.role === 'owner' ? 'employee' : 'owner';
    const otherLabel = u.role === 'owner' ? 'جعله موظفاً' : 'جعله مديراً';
    const actions = self
      ? '<span class="text-slate-500">حسابك الحالي</span> <button type="button" class="btn-sm" data-action="my-pass">تغيير كلمة المرور</button>'
      : `<button type="button" class="btn-sm" data-action="user-role" data-id="${esc(u.id)}" data-role="${other}">${otherLabel}</button>
         ${u.role === 'employee' ? `<button type="button" class="btn-sm" data-action="user-perms" data-id="${esc(u.id)}">الصلاحيات</button>` : ''}
         <button type="button" class="btn-sm" data-action="user-reset" data-id="${esc(u.id)}">كلمة مرور جديدة</button>
         <button type="button" class="btn-icon" data-action="user-delete" data-id="${esc(u.id)}" aria-label="حذف المستخدم" title="حذف المستخدم">🗑️</button>`;
    return `<li class="log-item">
      <span class="space-y-1">
        <span class="block font-semibold text-slate-200 font-mono" dir="ltr">${esc(u.email)}</span>
        <span class="block text-slate-400">${badge} آخر دخول: <span class="font-mono">${esc(last)}</span></span>
        ${u.role === 'employee' ? `<span class="block text-slate-500">${esc(permSummary(u.perms))}</span>` : ''}
      </span>
      <span class="log-actions flex-wrap">${actions}</span>
    </li>`;
  }).join('');
}

async function loadUsers() {
  const list = $('usersList');
  if (!db) {
    list.innerHTML = '<li class="text-slate-500 text-center py-4">إدارة المستخدمين تحتاج الاتصال بـ Supabase.</li>';
    return;
  }
  list.innerHTML = '<li class="text-slate-500 text-center py-4">جاري التحميل...</li>';
  try {
    usersCache = (await usersApi('list')).users || [];
    renderUsers();
  } catch (err) {
    list.innerHTML = `<li class="text-rose-300 text-center py-4">${esc(friendlyUsersError(err))}</li>`;
  }
}

async function userAction(kind, id, newRole) {
  const u = usersCache.find((x) => x.id === id);
  if (!u) return;
  try {
    if (kind === 'role') {
      if (!confirm(`تغيير صلاحية ${u.email} إلى ${newRole === 'owner' ? 'مدير (صلاحيات كاملة)' : 'موظف'}؟`)) return;
      await usersApi('set_role', { user_id: id, role: newRole });
    } else if (kind === 'reset') {
      $('resetUser').textContent = u.email;
      $('resetPass').value = generatePassword();
      $('resetDlg').dataset.id = id;
      $('resetDlg').showModal();
      return;
    } else if (kind === 'delete') {
      if (!confirm(`حذف المستخدم ${u.email} نهائياً؟ لن يستطيع الدخول بعد الآن.`)) return;
      await usersApi('delete', { user_id: id });
    }
    toast('تم التنفيذ.');
    await loadUsers();
  } catch (err) {
    toast(friendlyUsersError(err), true);
  }
}

function openPermsDialog(id) {
  const u = usersCache.find((x) => x.id === id);
  if (!u) return;
  $('permsUser').textContent = u.email;
  $('permsGrid').innerHTML = permGridHtml('ep_', u.perms);
  $('permsDlg').dataset.id = id;
  $('permsDlg').showModal();
}
$('permsCancel').addEventListener('click', () => $('permsDlg').close());
$('permsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('permsDlg').dataset.id;
  const u = usersCache.find((x) => x.id === id);
  $('permsSave').disabled = true;
  try {
    await usersApi('set_perms', { user_id: id, perms: readPermGrid('ep_') });
    $('permsDlg').close();
    toast(`تم حفظ صلاحيات ${u ? u.email : ''}. تسري عند تحديث صفحته أو دخوله من جديد.`);
    await loadUsers();
  } catch (err) {
    toast(friendlyUsersError(err), true);
  } finally {
    $('permsSave').disabled = false;
  }
});
// المدير يعيّن كلمة مرور جديدة لأي مستخدم
$('resetCancel').addEventListener('click', () => $('resetDlg').close());
$('resetDlg').addEventListener('close', () => { $('resetPass').value = ''; });
$('resetGen').addEventListener('click', () => { $('resetPass').value = generatePassword(); });
$('resetCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('resetPass').value); toast('نُسخت كلمة المرور.'); } catch (_) { $('resetPass').select(); toast('تعذر النسخ التلقائي، انسخها يدوياً.', true); }
});
$('resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = $('resetPass').value;
  if (password.length < 8) { toast('كلمة المرور قصيرة (8 أحرف على الأقل).', true); return; }
  $('resetSave').disabled = true;
  try {
    await usersApi('reset_password', { user_id: $('resetDlg').dataset.id, password });
    toast(`تغيّرت كلمة مرور ${$('resetUser').textContent}. سلّمها له بشكل آمن.`);
    $('resetDlg').close();
  } catch (err) { toast(friendlyUsersError(err), true); } finally { $('resetSave').disabled = false; }
});
function togglePermGrid() { $('newUserPermsBox').classList.toggle('hidden', $('newUserRole').value !== 'employee'); }
$('newUserRole').addEventListener('change', togglePermGrid);
$('newUserPerms').innerHTML = permGridHtml('np_', {});
togglePermGrid();

$('generatePasswordBtn').addEventListener('click', () => { $('newUserPassword').value = generatePassword(); });
$('refreshUsersBtn').addEventListener('click', loadUsers);

$('addUserForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!db) { toast('إدارة المستخدمين تحتاج الاتصال بـ Supabase.', true); return; }
  const email = $('newUserEmail').value.trim();
  const password = $('newUserPassword').value;
  const newRole = $('newUserRole').value;
  if (password.length < 8) { toast('كلمة المرور يجب ألا تقل عن 8 أحرف.', true); return; }
  if (newRole === 'owner' && !confirm('المدير يملك صلاحيات كاملة (الأرباح، الحذف، إدارة المستخدمين). هل تريد المتابعة؟')) return;

  const btn = $('addUserBtn');
  btn.disabled = true;
  try {
    await usersApi('create', { email, password, role: newRole, perms: newRole === 'employee' ? readPermGrid('np_') : undefined });
    toast(`تم إنشاء المستخدم ${email}. سلّمه بريده وكلمة المرور.`);
    $('addUserForm').reset();
    $('newUserPerms').innerHTML = permGridHtml('np_', {});
    togglePermGrid();
    await loadUsers();
  } catch (err) {
    toast(friendlyUsersError(err), true);
  } finally {
    btn.disabled = false;
  }
});

function setAuthMode(mode) {
  document.body.classList.toggle('auth-pending', mode === 'pending');
  document.body.classList.toggle('auth-required', mode === 'required');
}

let signingIn = false;

function showLoginError(msg) {
  const box = $('loginError');
  box.textContent = msg;
  box.classList.remove('hidden');
}

// 'owner' | 'employee' | null (حساب بلا صلاحية). يرمي خطأ إن تعذر التحقق ولا يوجد كاش.
async function resolveRole(userId) {
  try {
    let { data, error } = await db.from('user_roles').select('role, perms').eq('user_id', userId).maybeSingle();
    if (error && /perms/.test(error.message || '')) ({ data, error } = await db.from('user_roles').select('role').eq('user_id', userId).maybeSingle()); // قبل permissions.sql
    myPerms = (data && data.perms && typeof data.perms === 'object') ? data.perms : {};
    // الجدول غير موجود = لم تُشغَّل security.sql بعد (لا توجد حماية أصلاً): نعمل بصلاحية المدير مؤقتاً
    if (error && /42P01|PGRST205|schema cache|does not exist/i.test(`${error.code || ''} ${error.message || ''}`)) return 'owner';
    if (error) throw error;
    const r = data && (data.role === 'owner' || data.role === 'employee') ? data.role : null;
    try {
      if (r) localStorage.setItem(ROLE_KEY, JSON.stringify({ userId, role: r, perms: myPerms }));
      else localStorage.removeItem(ROLE_KEY);
    } catch (_) { /* تجاهل */ }
    return r;
  } catch (err) {
    try {
      const c = JSON.parse(localStorage.getItem(ROLE_KEY) || 'null');
      if (c && c.userId === userId && (c.role === 'owner' || c.role === 'employee')) { myPerms = c.perms || {}; return c.role; }
    } catch (_) { /* تجاهل */ }
    throw err;
  }
}

// تبديل نوع البيانات المخزّنة على الجهاز عند تغيّر الدور (مدير ↔ موظف)
function prepareForRole(r) {
  if (state.mode === r) return true;
  // تغييرات المدير غير المرسلة لا تُمسح ولا يُسمح للموظف بتجاوزها
  if (state.mode === 'owner' && (state.outbox.length || state.fullPushPending)) return false;
  const keep = state.mode === 'employee' ? state.outbox : [];
  state = { ...freshState(), mode: r, outbox: keep };
  if (r === 'employee') { state.packages = []; state.distributors = []; }
  return true;
}

function applyRole() {
  const emp = role === 'employee';
  document.body.classList.toggle('role-employee', emp);
  $('recentPanel').classList.toggle('hidden', !emp);
  SideNav.render(); // القائمة حسب الصلاحيات
  const noOps = emp && permOf('operations') === 'none';
  if (noOps) {
    document.querySelectorAll('.page-section').forEach((x) => x.classList.add('hidden'));
    $('currentSectionTitle').textContent = 'مرحباً';
    $('noOpsNote').classList.remove('hidden');
    $('newOpBtn').classList.add('hidden');
    refreshNet();
    return;
  }
  $('noOpsNote').classList.add('hidden');
  const want = location.hash.slice(1);
  switchSection(sectionBtn(want) ? want : emp ? 'operations' : 'overview');
  refreshNet();
}

// عدّاد التنبيهات غير المقروءة بجانب رابط «التنبيهات» (كل دقيقة والصفحة ظاهرة)
function refreshAlertBadge() { if (db && role !== null) SideNav.refreshBadge(db); }

// شريط «حالة الشبكة الآن» في الصفحة الأولى: كل مربع يفتح صفحته. لا نعرض رقماً على أنه حالي إلا إن كان الفحص خلال آخر 12 دقيقة.
const NET_OLD_MIN = 12;
let netBusy = false;
async function refreshNet() {
  if (!db || !isAuthed || document.hidden || netBusy) return;
  netBusy = true;
  const old = (t) => !t || Date.now() - new Date(t).getTime() > NET_OLD_MIN * 60000;
  const get = async (q) => { try { const { data, error } = await q; return error ? null : data; } catch (_) { return null; } };
  const may = (k) => permOf(k) !== 'none';
  try {
    const [st, rt, hs, pp, net] = await Promise.all([
      may('routers') || may('pppoe') ? get(db.from('monitor_state').select('ccr_last_ping,last_scan_at').eq('id', 1).maybeSingle()) : null,
      may('routers') ? get(db.from('routers').select('online,last_seen,down_alerted').limit(2000)) : null,
      may('hotspot') ? get(db.from('hotspot_stats').select('taken_at,total').order('taken_at', { ascending: false }).limit(1)) : null,
      may('pppoe') ? get(db.from('pppoe_subs').select('online').limit(5000)) : null,
      may('health') ? get(db.from('net_state').select('taken_at,data').eq('id', 1).maybeSingle()) : null
    ]);
    const tile = (href, label, value, note, cls = '') => `<a class="net-t ${cls}" href="${href}"><span>${label}</span><b>${value}</b><small>${note}</small></a>`;
    const out = [], ping = !old(st?.ccr_last_ping);
    if (st) out.push(ping ? tile(may('health') ? 'health.html' : may('routers') ? 'routers.html' : 'pppoe.html', 'الـ CCR', 'متصل', 'المراقبة تعمل', 'ok') : tile(may('health') ? 'health.html' : may('routers') ? 'routers.html' : 'pppoe.html', 'الـ CCR', 'لا نبضات', 'البيانات قديمة، تأكد من برنامج المراقبة', 'bad'));
    if (net && Date.now() - new Date(net.taken_at) < 6 * 60000) {
      const t = ['1.1.1.1', '8.8.8.8'].map((k) => net.data.ping?.[k]?.loss).filter((x) => x != null), loss = t.length ? Math.min(...t) : null;
      const b = net.data.wan?.rx_bps;
      out.push(tile('health.html', 'خط الإنترنت، التحميل الآن', b == null ? '—' : `${(b / 1e6).toFixed(0)} <i>Mbps</i>`, loss == null ? 'لا قياس للفقد' : loss >= 100 ? 'مقطوع' : loss >= 20 ? `فقد ${loss}%` : 'الخط سليم', loss == null ? '' : loss >= 20 ? 'bad' : 'ok'));
    }
    if (rt) {
      const fresh = ping && !old(st?.last_scan_at);
      const on = rt.filter((r) => r.online && !old(r.last_seen)).length;
      const down = rt.filter((r) => r.online === false && (r.down_alerted || old(r.last_seen))).length;
      out.push(fresh ? tile('routers.html', 'الراوترات المتصلة', `${on} <i>من ${rt.length}</i>`, down ? `${down} منقطعة` : 'لا انقطاعات', down ? 'bad' : 'ok') : tile('routers.html', 'الراوترات المتصلة', '—', 'لا فحص حديث', 'warn'));
    }
    if (hs) out.push(hs[0] && !old(hs[0].taken_at) ? tile('hotspot.html', 'على الهوتسبوت الآن', hs[0].total, 'مستخدم متصل') : tile('hotspot.html', 'على الهوتسبوت الآن', '—', 'لا فحص حديث', 'warn'));
    if (pp) out.push(ping ? tile('pppoe.html', 'مشتركو PPPoE المتصلون', `${pp.filter((r) => r.online).length} <i>من ${pp.length}</i>`, `${pp.filter((r) => !r.online).length} غير متصل`) : tile('pppoe.html', 'مشتركو PPPoE المتصلون', '—', 'لا فحص حديث', 'warn'));
    if (out.length) $('netStrip').innerHTML = out.join('');
    $('netStrip').classList.toggle('hidden', !$('netStrip').innerHTML);
  } finally { netBusy = false; }
}
setInterval(() => { if (!document.hidden) { refreshAlertBadge(); refreshNet(); } }, 60000);

async function onSignedIn(session) {
  if (isAuthed || signingIn) return;
  signingIn = true;
  try {
    let r;
    try {
      r = await resolveRole(session.user.id);
    } catch (err) {
      console.error('role check failed:', err);
      showLoginError(`تعذر التحقق من صلاحية الحساب (${errText(err)}). تأكد من الاتصال بالإنترنت وحاول مجدداً.`);
      await db.auth.signOut();
      return;
    }
    if (!r) {
      showLoginError('هذا الحساب غير مفعّل. تواصل مع المدير لمنحك صلاحية.');
      await db.auth.signOut();
      return;
    }
    if (!prepareForRole(r)) {
      showLoginError('هذا الجهاز يحتوي تغييرات غير مرسلة من المدير. سجّل دخول المدير أولاً لإرسالها.');
      await db.auth.signOut();
      return;
    }
    role = r;
    currentUserId = session.user.id;
    isAuthed = true;
    persist();
    applyRole();
    refreshAlertBadge();
    renderAll();
    populatePackageDropdown();
    populatePurchasePackageDropdown();
    toggleDistributorSelect();
    setAuthMode('ready');
    const btn = $('logoutBtn');
    btn.classList.remove('hidden');
    btn.title = (session.user && session.user.email) || '';
    syncFromSupabase(false);
  } finally {
    signingIn = false;
  }
}

function onSignedOut() {
  isAuthed = false;
  setAuthMode('required');
  $('logoutBtn').classList.add('hidden');
  setSyncBadge('غير مسجّل', 'local');
}

async function signOutClicked() {
  if (!confirm('هل تريد تسجيل الخروج؟')) return;
  const hasPending = state.outbox.length > 0 || state.fullPushPending;
  const synced = hasPending ? await flushOutbox() : true;
  if (!synced && !confirm('توجد تغييرات لم تصل للسحابة بعد، وستبقى محفوظة على هذا الجهاز حتى تسجّل الدخول وتتم مزامنتها. هل تريد الخروج رغم ذلك؟')) return;

  await db.auth.signOut();

  // كل شيء محفوظ في السحابة: نمسح النسخة المحلية حتى لا تبقى بيانات على جهاز مشترك
  if (synced && state.outbox.length === 0) {
    try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(SAFETY_KEY); } catch (_) { /* تجاهل */ }
    state = freshState();
    renderAll();
    populatePackageDropdown();
    populatePurchasePackageDropdown();
    refreshSafetyButtonVisibility();
  }
}

$('logoutBtn').addEventListener('click', signOutClicked);

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!db) return;
  const btn = $('loginBtn');
  const errBox = $('loginError');
  btn.disabled = true;
  errBox.classList.add('hidden');
  try {
    const { error } = await db.auth.signInWithPassword({
      email: $('loginEmail').value.trim(),
      password: $('loginPassword').value
    });
    if (error) throw error;
    $('loginPassword').value = '';
    toast(`${SideNav.greeting()}، أهلاً بك`);
  } catch (err) {
    const raw = errText(err);
    errBox.textContent = /invalid login credentials/i.test(raw)
      ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
      : `تعذر تسجيل الدخول: ${raw}`;
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

if (db) {
  setSyncBadge(state.outbox.length ? `بانتظار الإرسال (${state.outbox.length})` : 'جاري الاتصال...', 'local');
  // الاستدعاء داخل setTimeout مقصود: لا يُنصح بطلبات Supabase داخل callback الحالة مباشرة
  db.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => { if (session) { if (!isAuthed) onSignedIn(session); } else onSignedOut(); }, 0);
  });
} else {
  setAuthMode('ready');
  setSyncBadge('محلي', 'local');
}

window.addEventListener('online', () => syncFromSupabase(false));

// عند الرجوع للصفحة: نسحب ما سجّله الآخرون (إن مرّت دقيقة على آخر سحب)، إلا إذا كان المستخدم يكتب أو في إعداداته تعديل غير محفوظ
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !isAuthed) return;
  refreshAlertBadge();
  refreshNet();
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '') || document.querySelector('dialog[open]');
  const dirty = num($('settingsCompanyRate').value, 0) !== state.settings.companyRate || num($('settingsWalletFee').value, 0) !== state.settings.walletFeePct;
  if (!typing && !dirty && Date.now() - lastPullAt > 60000) syncFromSupabase(false);
});

/* ════════════════════════════════════════════════════════════
   التطبيق القابل للتثبيت (PWA)
   ════════════════════════════════════════════════════════════ */
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker:', err));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('تم تحديث التطبيق. أغلقه وافتحه من جديد للحصول على آخر نسخة.');
  });
}
