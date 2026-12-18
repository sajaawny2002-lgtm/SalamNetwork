'use strict';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
let rows = [];
let scanState = null;
let outages = [];
const CCR_DOWN_MIN = 12;
let editingId = null;
let canEdit = true;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2600); }
function show(which, text) {
  $('msg').classList.toggle('hidden', which !== 'msg');
  $('login').classList.toggle('hidden', which !== 'login');
  $('main').classList.toggle('hidden', which !== 'main');
  $('addBtn').classList.toggle('hidden', which !== 'main' || !canEdit);
  if (text) $('msg').textContent = text;
}
const fmtDate = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('ar-EG-u-nu-latn', { year: 'numeric', month: 'short', day: 'numeric' }) : 'لم تتم');
const ageDays = (d) => (d ? Math.floor((Date.now() - new Date(d + 'T00:00:00')) / 864e5) : Infinity);
const isOld = (r) => ageDays(r.last_maintenance) > 180;
function ago(ts) {
  const m = Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 60000));
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 48) return `قبل ${h} ساعة` + (m % 60 ? ` و${m % 60} دقيقة` : '');
  return `قبل ${Math.floor(h / 24)} يوم`;
}
const fmtTs = (ts) => new Date(ts).toLocaleString('ar-EG-u-nu-latn');
const ipHref = (ip) => (/^[\w.\-:]+$/.test(ip) ? 'http://' + ip : null);

async function start() {
  if (!db) return show('msg', 'تعذر تحميل مكتبة Supabase، تحقق من الاتصال بالإنترنت.');
  const { data } = await db.auth.getSession();
  if (!data.session) return show('login');
  let { data: role, error } = await db.from('user_roles').select('role, perms').eq('user_id', data.session.user.id).maybeSingle();
  if (error && /perms/.test(error.message)) ({ data: role, error } = await db.from('user_roles').select('role').eq('user_id', data.session.user.id).maybeSingle()); // قبل permissions.sql
  if (error) return show('msg', 'تعذر التحقق من الصلاحية: ' + error.message);
  if (!['owner', 'employee'].includes(role?.role)) return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.routers ?? 'edit');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  show('main');
  await load();
  openFromLink();
}

// فتح راوتر محدد من رابط (مثلاً من صفحة التنبيهات): routers.html?ip=192.168.1.5
function openFromLink() {
  const ip = new URLSearchParams(location.search).get('ip');
  if (!ip) return;
  const r = rows.find((x) => x.ip === ip);
  if (!r) { $('q').value = ip; render(); return toast('لم يعد هذا الراوتر في القائمة'); }
  if (canEdit) openForm(r);
  else { $('q').value = ip; render(); } // عرض فقط: نُظهر بطاقته
  history.replaceState(null, '', location.pathname);
}

async function load() {
  const { data, error } = await db.from('routers').select('*').order('created_at', { ascending: false });
  if (error) {
    const missing = /relation|does not exist|schema cache/i.test(error.message);
    return show('msg', missing ? 'جدول الراوترات غير موجود: شغّل ملف routers.sql في Supabase أولاً.' : 'تعذر التحميل: ' + error.message);
  }
  rows = data;
  const st = await db.from('monitor_state').select('*').eq('id', 1).maybeSingle();
  scanState = st.error ? null : st.data;
  const out = await db.from('ccr_outages').select('*').order('down_from', { ascending: false }).limit(10);
  outages = out.error ? [] : out.data;
  render();
}

// المراقبة متوقفة: لا نبضة حديثة من البرنامج → حالات الاتصال المخزّنة قديمة ولا يُعتمد عليها
function monitorStale() {
  const t = scanState?.ccr_last_ping || scanState?.last_scan_at;
  return !t || (Date.now() - new Date(t).getTime()) / 60000 > CCR_DOWN_MIN;
}
const effOnline = (r) => (monitorStale() ? null : r.online);

function render() {
  const q = $('q').value.trim().toLowerCase();
  const st = $('fStatus').value;
  const fi = $('fIface').value;
  let list = rows.filter((r) => (!fi || r.iface === fi) &&
    (!st || (st === 'on' ? effOnline(r) === true : st === 'off' ? effOnline(r) === false : st === 'new' ? r.auto_added : r.status === st)) &&
    (!q || [r.model, r.location, r.ip, r.fault_type, r.notes].some((v) => String(v || '').toLowerCase().includes(q))));
  const sort = $('fSort').value;
  list = [...list].sort((a, b) =>
    sort === 'loc' ? a.location.localeCompare(b.location, 'ar')
    : sort === 'new' ? b.created_at.localeCompare(a.created_at)
    : (a.last_maintenance || '').localeCompare(b.last_maintenance || ''));

  const cur = $('fIface').value;
  const ifs = [...new Set(rows.map((r) => r.iface).filter(Boolean))].sort();
  if ($('fIface').options.length !== ifs.length + 1) {
    $('fIface').innerHTML = '<option value="">كل الإنترفيسات</option>' + ifs.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
    $('fIface').value = ifs.includes(cur) ? cur : '';
  }
  renderCcr();
  $('sTotal').textContent = rows.length;
  $('sOk').textContent = rows.filter((r) => r.status === 'ok').length;
  $('sBad').textContent = rows.filter((r) => r.status === 'fault').length;
  $('sOn').textContent = rows.filter((r) => effOnline(r) === true).length;
  $('sOff').textContent = rows.filter((r) => effOnline(r) === false).length;
  $('scanInfo').textContent = scanState?.last_scan_at ? `آخر فحص من المايكروتك: ${new Date(scanState.last_scan_at).toLocaleString('ar-EG-u-nu-latn')} — وُجد ${scanState.found} وأُضيف ${scanState.added} جديد` : 'لم يتم أي فحص من المايكروتك بعد.';
  $('sOld').textContent = rows.filter(isOld).length;

  $('list').innerHTML = list.length ? list.map((r) => {
    const href = r.ip && ipHref(r.ip);
    const on = effOnline(r);
    return `<article class="card ${r.status === 'fault' ? 'fault' : ''}">
      <div class="row"><h3><span class="dot ${on === true ? 'on' : on === false ? 'off' : ''}" title="${on === true ? 'متصل' : on === false ? 'منقطع' : monitorStale() ? 'المراقبة متوقفة — الحالة غير محدّثة' : 'لم يُفحص'}"></span>${esc(r.model)}</h3><span class="badge ${r.status}">${r.status === 'fault' ? 'فيه عطل' : 'بدون عطل'}</span></div>
      <div class="row"><span>📍 المكان</span><span>${esc(r.location)}</span></div>
      <div class="row"><span>🌐 IP</span>${r.ip ? (href ? `<a class="ip" href="${esc(href)}" target="_blank" rel="noopener">${esc(r.ip)}</a>` : `<span class="ip">${esc(r.ip)}</span>`) : '<span>—</span>'}</div>
      ${r.auto_added ? '<div><span class="badge new">جديد — عدّل الاسم والمكان</span></div>' : ''}
      ${r.iface ? `<div class="row"><span>🔌 الإنترفيس</span><span class="ip">${r.iface === '-' ? 'ping عادي' : esc(r.iface)}</span></div>` : ''}
      ${on === false ? `<div class="row off-txt"><span>⛔ منقطع — آخر اتصال</span><span>${r.last_seen ? esc(ago(r.last_seen)) + ' (' + esc(fmtTs(r.last_seen)) + ')' : 'غير معروف'}</span></div>`
        : r.last_seen ? `<div class="row"><span>${monitorStale() ? '⏸ آخر ظهور (قبل توقف المراقبة)' : '📶 آخر ظهور'}</span><span>${esc(ago(r.last_seen))} (${esc(fmtTs(r.last_seen))})</span></div>` : ''}
      <div class="row"><span>🛠 آخر صيانة</span><span style="${isOld(r) ? 'color:var(--warn)' : ''}">${fmtDate(r.last_maintenance)}</span></div>
      <div class="row"><span>⚠️ العطل</span><span>${esc(r.fault_type) || '—'}</span></div>
      ${r.notes ? `<div class="note">${esc(r.notes)}</div>` : ''}
      ${canEdit ? `<div class="acts">
        <button class="btn sm sec" data-act="edit" data-id="${esc(r.id)}">تعديل</button>
        <button class="btn sm sec" data-act="done" data-id="${esc(r.id)}" title="تسجيل صيانة اليوم وإغلاق العطل">✔ تمت صيانة اليوم</button>
        <button class="btn sm danger" data-act="del" data-id="${esc(r.id)}">حذف</button>
      </div>` : ''}</article>`;
  }).join('') : '<div class="empty" style="grid-column:1/-1">لا توجد راوترات مطابقة. اضغط «إضافة راوتر» للبدء.</div>';
}

const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

function openForm(r) {
  editingId = r?.id || null;
  $('dTitle').textContent = r ? 'تعديل راوتر' : 'إضافة راوتر';
  $('fModel').value = r?.model || '';
  $('fLoc').value = r?.location || '';
  $('fIp').value = r?.ip || '';
  $('fIface2').value = r?.iface || '';
  $('fStat').value = r?.status || 'ok';
  $('fDate').value = r?.last_maintenance || '';
  $('fFault').value = r?.fault_type || '';
  $('fNotes').value = r?.notes || '';
  $('ifaceList').innerHTML = '<option value="-">ping عادي (جهاز في شبكة أخرى عبر التوجيه)</option>' + [...new Set(rows.map((x) => x.iface).filter((x) => x && x !== '-'))].sort().map((x) => `<option value="${esc(x)}"></option>`).join('');
  $('dErr').textContent = '';
  $('dlg').showModal();
}

function validIp(v) {
  if (!v) return true;
  if (/^\d+(\.\d+){3}$/.test(v)) return v.split('.').every((n) => +n <= 255);
  return /^[A-Za-z0-9.\-:]+$/.test(v); // اسم نطاق أو IPv6
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rec = {
    model: $('fModel').value.trim(), location: $('fLoc').value.trim(), ip: $('fIp').value.trim(), iface: $('fIface2').value.trim(),
    status: $('fStat').value, auto_added: false, last_maintenance: $('fDate').value || null,
    fault_type: $('fFault').value.trim(), notes: $('fNotes').value.trim(), updated_at: new Date().toISOString()
  };
  if (!rec.model || !rec.location) return ($('dErr').textContent = 'النوع والمكان مطلوبان');
  if (!/^[\w.\-\/ ]{0,40}$/.test(rec.iface)) return ($('dErr').textContent = 'اسم الإنترفيس غير صالح');
  if (!validIp(rec.ip)) return ($('dErr').textContent = 'عنوان IP غير صالح');
  if (rec.last_maintenance && rec.last_maintenance > today()) return ($('dErr').textContent = 'تاريخ الصيانة في المستقبل');
  $('saveBtn').disabled = true;
  const res = editingId ? await db.from('routers').update(rec).eq('id', editingId) : await db.from('routers').insert(rec);
  $('saveBtn').disabled = false;
  if (res.error) return ($('dErr').textContent = res.error.code === '23505' ? 'هذا الـ IP مسجّل لراوتر آخر' : 'تعذر الحفظ: ' + res.error.message);
  $('dlg').close();
  toast('تم الحفظ');
  await load();
});
$('cancelBtn').onclick = () => $('dlg').close();
$('addBtn').onclick = () => openForm(null);
['q', 'fStatus', 'fSort', 'fIface'].forEach((id) => $(id).addEventListener('input', render));

$('list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const r = rows.find((x) => x.id === b.dataset.id);
  if (!r) return;
  if (b.dataset.act === 'edit') return openForm(r);
  if (b.dataset.act === 'del') {
    if (!confirm('حذف هذا الراوتر نهائياً؟\n' + r.model + ' — ' + r.location)) return;
    const { error } = await db.from('routers').delete().eq('id', r.id);
    if (error) return toast('تعذر الحذف: ' + error.message);
    toast('تم الحذف');
  } else {
    const { error } = await db.from('routers').update({ last_maintenance: today(), status: 'ok', updated_at: new Date().toISOString() }).eq('id', r.id);
    if (error) return toast('تعذر التحديث: ' + error.message);
    toast('تم تسجيل الصيانة');
  }
  await load();
});

function renderCcr() {
  const last = scanState?.ccr_last_ping;
  const st = $('ccrState'), sub = $('ccrSub');
  if (!last) { st.textContent = '📡 الـ CCR: لا توجد نبضات بعد'; st.style.color = 'var(--mut)'; sub.textContent = 'شغّل برنامج المراقبة (monitor.py) على جهازك.'; }
  else if ((Date.now() - new Date(last).getTime()) / 60000 > CCR_DOWN_MIN) {
    st.textContent = '🔴 الـ CCR: لا نبضات حديثة'; st.style.color = 'var(--bad)';
    sub.textContent = `آخر نبضة ${ago(last)} (${fmtTs(last)}) — إما أن برنامج المراقبة متوقف على جهازك، أو انقطعت الكهرباء/الإنترنت عن الـ CCR. حالات الراوترات أدناه غير محدّثة.`;
  } else {
    st.textContent = '🟢 الـ CCR: متصل'; st.style.color = 'var(--ok)';
    sub.textContent = `آخر نبضة ${ago(last)}` + (scanState.ccr_uptime ? ` — مدة التشغيل: ${scanState.ccr_uptime}` : '');
  }
  $('ccrOut').classList.toggle('hidden', !outages.length);
  $('ccrOutList').innerHTML = outages.map((o) => `<div>⛔ ${esc(fmtTs(o.down_from))} ← ${esc(fmtTs(o.down_to))} (${esc(o.minutes)} دقيقة)</div>`).join('');
}
setInterval(() => { if (!document.hidden && !$('main').classList.contains('hidden') && !$('dlg').open) load(); }, 60000); // لا تحميل والتبويب مخفي (توفيراً لحصة Supabase)

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

start();
