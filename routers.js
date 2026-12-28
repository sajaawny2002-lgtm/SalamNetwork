'use strict';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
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
// ago() في refresh.js
const fmtTs = (ts) => new Date(ts).toLocaleString('ar-EG-u-nu-latn');
const ipHref = (ip) => (/^[\w.\-:]+$/.test(ip) ? 'http://' + ip : null);

async function start() {
  if (!db) return show('msg', 'تعذر تحميل مكتبة Supabase، تحقق من الاتصال بالإنترنت.');
  const data = { session: await window.ensureSession(db) };
  if (!data.session) return show('login');
  let { data: role, error } = await db.from('user_roles').select('role, perms').eq('user_id', data.session.user.id).maybeSingle();
  if (error && /perms/.test(error.message)) ({ data: role, error } = await db.from('user_roles').select('role').eq('user_id', data.session.user.id).maybeSingle()); // قبل permissions.sql
  if (error) { AutoRefresh.retry(start); return show('msg', 'تعذر التحقق من الصلاحية: ' + error.message + ' (ستُعاد المحاولة تلقائياً)'); }
  if (!['owner', 'employee'].includes(role?.role)) return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.routers ?? 'edit');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  await AutoRefresh.start({ db, show, load, source: () => ({ label: 'آخر فحص للراوترات', ts: scanState?.last_scan_at }), onFirst: openFromLink });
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
    throw new Error(missing ? 'جدول الراوترات غير موجود: شغّل ملف routers.sql في Supabase أولاً.' : 'تعذر التحميل: ' + error.message);
  }
  const st = await db.from('monitor_state').select('*').eq('id', 1).maybeSingle();
  if (st.error) throw new Error('تعذر التحميل: ' + st.error.message);
  rows = data;
  scanState = st.data;
  const out = await db.from('ccr_outages').select('*').order('down_from', { ascending: false }).limit(10);
  outages = out.error ? [] : out.data;
  render();
}

// حالات الراوترات قديمة: لا نبضة حديثة من البرنامج، أو البرنامج يعمل لكن فحص الراوترات نفسه متأخر
const tooOld = (t) => !t || (Date.now() - new Date(t).getTime()) / 60000 > CCR_DOWN_MIN;
const pingStale = () => tooOld(scanState?.ccr_last_ping);
const monitorStale = () => pingStale() || tooOld(scanState?.last_scan_at);
// true متصل، false منقطع، 'wait' لم يرد في آخر فحص ولم يتأكد انقطاعه بعد (يصل التنبيه بعد 5 فحوص، نحو 10 دقائق)، null غير معروف
const effOnline = (r) => (monitorStale() ? null : r.online === false && !r.down_alerted && r.last_seen && !tooOld(r.last_seen) ? 'wait'
  : r.online && tooOld(r.last_seen) ? null : r.online); // لا أخضر إلا لمن رآه الفحص نفسه حديثاً

function render() {
  const q = $('q').value.trim().toLowerCase();
  const st = $('fStatus').value;
  const fi = $('fIface').value;
  let list = rows.filter((r) => (!fi || r.iface === fi) &&
    (!st || (st === 'on' ? effOnline(r) === true : st === 'off' ? effOnline(r) === false : st === 'wait' ? effOnline(r) === 'wait' : st === 'old' ? isOld(r) : st === 'off1d' ? effOnline(r) === false && r.last_seen && Date.now() - new Date(r.last_seen) > 864e5 : st === 'new' ? r.auto_added : r.status === st)) &&
    (!q || [r.model, r.location, r.ip, r.fault_type, r.notes].some((v) => String(v || '').toLowerCase().includes(q))));
  const sort = $('fSort').value;
  const rank = (r) => { const o = effOnline(r); return o === false ? 0 : o === 'wait' ? 1 : o === null ? 2 : 3; };
  const byIp = (a, b) => String(a.ip || '').localeCompare(String(b.ip || ''), 'en', { numeric: true });
  list = [...list].sort((a, b) =>
    sort === 'state' ? rank(a) - rank(b) || byIp(a, b) :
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
  $('sBad').textContent = rows.filter((r) => r.status === 'fault').length;
  $('sOn').textContent = rows.filter((r) => effOnline(r) === true).length;
  $('sOff').textContent = rows.filter((r) => effOnline(r) === false).length;
  const waiting = rows.filter((r) => effOnline(r) === 'wait').length;
  $('scanInfo').textContent = !scanState?.last_scan_at ? 'لم يتم أي فحص من المايكروتك بعد.'
    : monitorStale() ? (pingStale() ? '' : `فحص الراوترات متأخر رغم أن الـ CCR متصل، آخر فحص ${ago(scanState.last_scan_at)}. الحالات أدناه غير محدّثة.`)
    : [waiting ? `${waiting} لم ترد في آخر فحص وجارٍ التأكد منها` : '', scanState.added ? `أُضيف ${scanState.added} جديد في آخر فحص` : ''].filter(Boolean).join(' · ');
  $('sOld').textContent = rows.filter(isOld).length;

  const HEAD = `<div class="item head"><div class="c">الجهاز</div><div class="c">الإنترفيس</div><div class="c">آخر ظهور</div><div class="c">آخر صيانة</div><div class="c">العطل</div><div class="c"></div></div>`;
  $('list').innerHTML = list.length ? HEAD + list.map((r) => {
    const href = r.ip && ipHref(r.ip);
    const on = effOnline(r);
    const [cls, word] = on === true ? ['on', 'متصل'] : on === false ? ['off', 'منقطع'] : on === 'wait' ? ['wait', 'لم يرد'] : ['', 'غير مؤكد'];
    const ip = r.ip ? (href ? `<a class="ip" href="${esc(href)}" target="_blank" rel="noopener" title="فتح صفحة الجهاز">${esc(r.ip)}</a>` : `<span class="ip">${esc(r.ip)}</span>`) : '';
    const unnamed = r.auto_added; // لم يُسمَّ بعد: العنوان هو ما يميّزه
    return `<article class="item">
      <div class="c main"><span class="st ${cls}">${word}</span><div>
        <h3>${unnamed && ip ? ip : esc(r.model)}</h3>
        <div class="sub">${unnamed ? 'جهاز جديد بحاجة لتسمية' : [esc(r.location), ip].filter(Boolean).join(' · ')}</div></div></div>
      <div class="c" data-l="الإنترفيس">${r.iface ? (r.iface === '-' ? 'ping عادي' : `<span class="ip">${esc(r.iface)}</span>`) : '<span class="nil">—</span>'}</div>
      <div class="c num ${on === false ? 'off-txt' : ''}" data-l="آخر ظهور"${r.last_seen ? ` title="${esc(fmtTs(r.last_seen))}"` : ''}>${r.last_seen ? esc(ago(r.last_seen)) : '<span class="nil">غير معروف</span>'}</div>
      <div class="c num" data-l="آخر صيانة"${isOld(r) && r.last_maintenance ? ' style="color:var(--warn)"' : ''}>${r.last_maintenance ? fmtDate(r.last_maintenance) : '<span class="nil">لم تُسجّل</span>'}</div>
      <div class="c" data-l="العطل">${r.status === 'fault' ? `<span class="badge fault">${esc(r.fault_type && r.fault_type !== 'لا يوجد' ? r.fault_type : 'فيه عطل')}</span>` : '<span class="nil">لا يوجد</span>'}</div>
      ${canEdit ? `<div class="c acts">
        <button class="btn sm sec" data-act="edit" data-id="${esc(r.id)}">${unnamed ? 'تسمية' : 'تعديل'}</button>
        <button class="btn sm sec" data-act="done" data-id="${esc(r.id)}" title="تسجيل صيانة اليوم وإغلاق العطل">تمت الصيانة</button>
        <button class="btn sm danger" data-act="del" data-id="${esc(r.id)}">حذف</button>
      </div>` : '<div class="c"></div>'}
      ${r.notes ? `<div class="full note">${esc(r.notes)}</div>` : ''}</article>`;
  }).join('') : `<div class="empty" style="grid-column:1/-1">${rows.length ? 'لا توجد أجهزة مطابقة للبحث أو الفلتر.' : 'لا توجد أجهزة بعد. اضغط «إضافة راوتر» للبدء.'}</div>`;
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
  await AutoRefresh.now();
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
  await AutoRefresh.now();
});

function renderCcr() {
  const last = scanState?.ccr_last_ping;
  const st = $('ccrState'), sub = $('ccrSub');
  if (!last) { st.textContent = 'الـ CCR: لا نبضات بعد'; st.className = 'st'; sub.textContent = 'شغّل برنامج المراقبة (monitor.py) على جهازك.'; }
  else if ((Date.now() - new Date(last).getTime()) / 60000 > CCR_DOWN_MIN) {
    st.textContent = 'الـ CCR: لا نبضات حديثة'; st.className = 'st off';
    sub.textContent = `آخر نبضة ${ago(last)} (${fmtTs(last)}) — إما أن برنامج المراقبة متوقف على جهازك، أو انقطعت الكهرباء/الإنترنت عن الـ CCR. حالات الراوترات أدناه غير محدّثة.`;
  } else {
    st.textContent = 'الـ CCR متصل'; st.className = 'st on';
    sub.textContent = `آخر نبضة ${ago(last)}` + (scanState.ccr_uptime ? ` — مدة التشغيل: ${scanState.ccr_uptime}` : '');
  }
  $('ccrOut').classList.toggle('hidden', !outages.length);
  $('ccrOutList').innerHTML = outages.map((o) => `<div class="num">${esc(fmtTs(o.down_from))} ← ${esc(fmtTs(o.down_to))} (${esc(o.minutes)} دقيقة)</div>`).join('');
}

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

start();
