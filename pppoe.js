'use strict';
const TOP_BTN = 'addBtn';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
let canEdit = true;
const STALE_MIN = 12; // لا بيانات حديثة من المراقب لأكثر من 12 دقيقة = المراقبة متوقفة
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2600); }
function show(which, text) {
  $('msg').classList.toggle('hidden', which !== 'msg');
  $('login').classList.toggle('hidden', which !== 'login');
  $('main').classList.toggle('hidden', which !== 'main');
  if ($(TOP_BTN)) $(TOP_BTN).classList.toggle('hidden', which !== 'main' || (TOP_BTN === 'addBtn' && !canEdit));
  if (text) $('msg').textContent = text;
}
// ago() في refresh.js
const fmtTs = (ts) => new Date(ts).toLocaleString('ar-EG-u-nu-latn');
const stale = (ts) => !ts || (Date.now() - new Date(ts).getTime()) / 60000 > STALE_MIN;
async function start() {
  if (!db) return show('msg', 'تعذر تحميل مكتبة Supabase، تحقق من الاتصال بالإنترنت.');
  const data = { session: await window.ensureSession(db) };
  if (!data.session) return show('login');
  let { data: role, error } = await db.from('user_roles').select('role, perms').eq('user_id', data.session.user.id).maybeSingle();
  if (error && /perms/.test(error.message)) ({ data: role, error } = await db.from('user_roles').select('role').eq('user_id', data.session.user.id).maybeSingle()); // قبل permissions.sql
  if (error) { AutoRefresh.retry(start); return show('msg', 'تعذر التحقق من الصلاحية: ' + error.message + ' (ستُعاد المحاولة تلقائياً)'); }
  if (!['owner', 'employee'].includes(role?.role)) return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.pppoe ?? 'edit');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  await AutoRefresh.start({ db, show, load, source: () => ({ label: 'آخر فحص للمشتركين', ts: lastCheck() }), onFirst: () => { openFromLink(); live.poll(); } });
}

// فتح مشترك من رابط (مثلاً من صفحة التنبيهات): pppoe.html?user=ahmad
function openFromLink() {
  const u = new URLSearchParams(location.search).get('user');
  if (!u) return;
  const r = rows.find((x) => x.username === u);
  if (!r) { $('q').value = u; render(); return toast('لم يعد هذا المشترك في القائمة'); }
  if (canEdit) openForm(r);
  else { $('q').value = u; render(); }
  history.replaceState(null, '', location.pathname);
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

let rows = [], state = null, editingId = null;
const live = LiveTraffic(db, onLive); // القراءة المباشرة (refresh.js)
// سرعة المشترك: من القراءة المباشرة إن كانت حديثة (التحميل=tx والرفع=rx)، وإلا من آخر فحص محفوظ
function speedOf(r) {
  if (live.fresh()) { const v = live.data('pppoe')[r.username]; return v ? { up: v[0], down: v[1] } : null; }
  return r.tx_bps != null || r.rx_bps != null ? { up: r.rx_bps, down: r.tx_bps } : null;
}
function updateLive() {
  const f = live.fresh();
  document.querySelectorAll('[data-spd]').forEach((el) => {
    const r = rows.find((x) => x.username === el.dataset.spd); const v = r && speedOf(r);
    el.textContent = v ? `↓ ${fmtRate(v.down) || '—'}\n↑ ${fmtRate(v.up) || '—'}` : '—';
  });
  live.badge();
  const top = f ? Object.entries(live.data('pppoe')).map(([u, v]) => ({ u, d: v[1], up: v[0] })).filter((x) => x.d + x.up > 0).sort((a, b2) => (b2.d + b2.up) - (a.d + a.up)).slice(0, 5) : [];
  $('topNow').innerHTML = top.length ? 'الأعلى استخداماً الآن: ' + top.map((x) => { const r = rows.find((y) => y.username === x.u); return `<a href="#" data-q="${esc(x.u)}">${esc(r?.owner_name || x.u)}</a>  <span dir="ltr">↓${esc(fmtRate(x.d) || '—')}</span>`; }).join(' · ') : '';
}
// الترتيب حسب السرعة: نعيد بناء القائمة كل 15 ثانية فقط حتى لا تتحرك البطاقات تحت الإصبع، والأرقام نفسها تتحدّث كل قراءة
let sortedAt = 0;
function onLive() {
  if ($('fSort').value === 'speed' && Date.now() - sortedAt > 15000) render(); else updateLive();
}
const fmtBytes = (n) => { if (n == null) return '—'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0, v = Number(n); while (v >= 1024 && i < 4) { v /= 1024; i++; } return (i ? v.toFixed(v >= 100 ? 0 : 1) : v) + ' ' + u[i]; };
const fmtRate = (b) => (b == null ? null : b >= 1e6 ? (b / 1e6).toFixed(1) + ' Mbps' : (b / 1e3).toFixed(0) + ' Kbps');
const curMonth = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
// استهلاك هذا الشهر: التحميل = tx (من المايكروتك نحو المشترك)، الرفع = rx
const monthUse = (r) => (r.month_key === curMonth() ? { down: Number(r.month_tx || 0), up: Number(r.month_rx || 0) } : { down: 0, up: 0 });

const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const daysLeft = (d) => (d ? Math.round((new Date(d + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5) : null);
const fmtDate = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('ar-EG-u-nu-latn', { year: 'numeric', month: 'short', day: 'numeric' }) : 'غير محدد');
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + n); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
// آخر فحص فعلي للمشتركين: أحدث ظهور لمشترك متصل (وإن لم يكن أحد متصلاً فآخر نبضة)
const lastCheck = () => rows.reduce((m, r) => (r.online && r.last_seen && (!m || new Date(r.last_seen) > new Date(m)) ? r.last_seen : m), null) || state?.ccr_last_ping;
const isStale = () => stale(state?.ccr_last_ping) || stale(lastCheck());
const eff = (r) => (isStale() ? null : r.online);

async function load() {
  const { data, error } = await db.from('pppoe_subs').select('*').order('created_at', { ascending: false }).limit(5000);
  if (error) {
    const missing = /relation|does not exist|schema cache/i.test(error.message);
    throw new Error(missing ? 'جدول المشتركين غير موجود: شغّل ملف subscribers.sql في Supabase أولاً.' : 'تعذر التحميل: ' + error.message);
  }
  const st = await db.from('monitor_state').select('ccr_last_ping').eq('id', 1).maybeSingle();
  if (st.error) throw new Error('تعذر التحميل: ' + st.error.message);
  rows = data;
  state = st.data;
  render();
}

function expBadge(r) {
  const n = daysLeft(r.expires_on);
  if (n === null) return '<span class="badge">بدون تاريخ</span>';
  if (n < 0) return `<span class="badge exp">منتهي منذ ${-n} يوم</span>`;
  if (n === 0) return '<span class="badge exp">ينتهي اليوم</span>';
  return `<span class="badge ${n <= 7 ? 'soon' : 'ok'}">باقي ${n} يوم</span>`;
}

function render() {
  const q = $('q').value.trim().toLowerCase();
  const f = $('fStatus').value, sort = $('fSort').value;
  sortedAt = Date.now();
  const dl = (r) => daysLeft(r.expires_on);
  const match = {
    '': () => true, on: (r) => eff(r) === true, off: (r) => eff(r) === false,
    soon: (r) => dl(r) !== null && dl(r) >= 0 && dl(r) <= 7, exp: (r) => dl(r) !== null && dl(r) < 0,
    noexp: (r) => dl(r) === null, noname: (r) => !r.owner_name, dis: (r) => r.disabled
  }[f] || (() => true);
  let list = rows.filter((r) => match(r) && (!q || [r.username, r.owner_name, r.ip, r.phone, r.profile, r.notes].some((v) => String(v || '').toLowerCase().includes(q))));
  list = [...list].sort((a, b) =>
    sort === 'name' ? (a.owner_name || '\uffff').localeCompare(b.owner_name || '\uffff', 'ar')
    : sort === 'user' ? a.username.localeCompare(b.username, 'en', { numeric: true })
    : sort === 'speed' ? (() => { const t = (r) => { const v = speedOf(r); return v ? (v.down || 0) + (v.up || 0) : -1; }; return t(b) - t(a); })()
    : sort === 'use' ? (monthUse(b).down + monthUse(b).up) - (monthUse(a).down + monthUse(a).up)
    : sort === 'new' ? b.created_at.localeCompare(a.created_at)
    : (dl(a) ?? 1e9) - (dl(b) ?? 1e9));

  $('stale').classList.toggle('hidden', !isStale());
  $('stale').textContent = stale(state?.ccr_last_ping) ? `المراقبة متوقفة${state?.ccr_last_ping ? '، آخر نبضة ' + ago(state.ccr_last_ping) : ''}. حالة الاتصال والـ IP غير محدّثة.`
    : `فحص المشتركين متأخر رغم أن الـ CCR متصل، آخر فحص ${ago(lastCheck())}. حالة الاتصال والـ IP غير محدّثة.`;
  $('sTotal').textContent = rows.length;
  $('sOn').textContent = rows.filter((r) => eff(r) === true).length;
  $('sOff').textContent = rows.filter((r) => eff(r) === false).length;
  $('sSoon').textContent = rows.filter((r) => dl(r) !== null && dl(r) >= 0 && dl(r) <= 7).length;
  $('sExp').textContent = rows.filter((r) => dl(r) !== null && dl(r) < 0).length;
  $('sNoName').textContent = rows.filter((r) => !r.owner_name).length;
  const mu = rows.reduce((a, r) => { const u = monthUse(r); return { d: a.d + u.down, u: a.u + u.up }; }, { d: 0, u: 0 });
  $('sUse').textContent = mu.d + mu.u ? `↓ ${fmtBytes(mu.d)}` : '—';

  const HEAD = `<div class="item head"><div class="c">المشترك</div><div class="c">السرعة الآن</div><div class="c">IP</div><div class="c">الباقة</div><div class="c">استهلاك الشهر</div><div class="c">الاشتراك</div><div class="c"></div></div>`;
  $('list').innerHTML = list.length ? HEAD + list.map((r) => {
    const on = eff(r), nil = '<span class="nil">—</span>';
    const [cls, word] = on === true ? ['on', 'متصل'] : on === false ? ['off', 'منقطع'] : ['', 'غير مؤكد'];
    const seen = on === true ? (r.uptime ? 'متصل منذ ' + r.uptime : '') : r.last_seen ? 'آخر ظهور ' + ago(r.last_seen) : 'لم يظهر بعد';
    const total = Number(r.tx_total || 0) + Number(r.rx_total || 0) > 0 ? `الإجمالي منذ بدء التتبع: تحميل ${fmtBytes(r.tx_total)}، رفع ${fmtBytes(r.rx_total)}` : '';
    return `<article class="item">
      <div class="c main"><span class="st ${cls}">${word}</span><div>
        <h3>${r.owner_name ? esc(r.owner_name) : `<span class="ip">${esc(r.username)}</span>`}</h3>
        <div class="sub">${[r.owner_name ? `<span class="ip">${esc(r.username)}</span>` : 'بدون اسم صاحب', r.phone ? `<span class="ip">${esc(r.phone)}</span>` : '', esc(seen)].filter(Boolean).join(' · ')}</div>
        ${r.disabled ? '<span class="badge exp">معطّل في المايكروتك</span>' : ''}</div></div>
      <div class="c num" data-l="السرعة الآن">${on === true ? `<span class="duo" data-spd="${esc(r.username)}">—</span>` : nil}</div>
      <div class="c" data-l="IP">${r.ip ? `<span class="ip">${esc(r.ip)}</span>` : nil}</div>
      <div class="c" data-l="الباقة">${r.profile ? `<bdi>${esc(r.profile)}</bdi>` : nil}</div>
      <div class="c num" data-l="استهلاك الشهر" title="${esc(total)}">${r.month_key ? `<span class="duo">↓ ${esc(fmtBytes(monthUse(r).down))}\n↑ ${esc(fmtBytes(monthUse(r).up))}</span>` : nil}</div>
      <div class="c num" data-l="الاشتراك">${expBadge(r)}${r.expires_on ? `<div class="sub">${esc(fmtDate(r.expires_on))}</div>` : ''}</div>
      ${canEdit ? `<div class="c acts">
        <button class="btn sm sec" data-act="edit" data-id="${esc(r.id)}">تعديل</button>
        <button class="btn sm sec" data-act="renew" data-id="${esc(r.id)}" title="تجديد 30 يوماً">تجديد شهر</button>
        <button class="btn sm danger" data-act="del" data-id="${esc(r.id)}">حذف</button>
      </div>` : '<div class="c"></div>'}
      ${r.notes ? `<div class="full note">${esc(r.notes)}</div>` : ''}</article>`;
  }).join('') : `<div class="empty" style="grid-column:1/-1">${rows.length ? 'لا يوجد مشتركون مطابقون للبحث أو الفلتر.' : 'لا يوجد مشتركون بعد. تُضاف الحسابات تلقائياً عند تشغيل برنامج المراقبة، أو اضغط «إضافة مشترك».'}</div>`;
  updateLive();
}

function openForm(r) {
  editingId = r?.id || null;
  $('dTitle').textContent = r ? 'تعديل مشترك' : 'إضافة مشترك';
  $('fUser').value = r?.username || ''; $('fUser').readOnly = !!r; // اليوزرنيم مفتاح الربط مع المايكروتك
  $('fOwner').value = r?.owner_name || ''; $('fPhone').value = r?.phone || '';
  $('fExp').value = r?.expires_on || ''; $('fProf').value = r?.profile || '';
  $('fIp').value = r?.ip || ''; $('fNotes').value = r?.notes || '';
  $('dErr').textContent = '';
  $('dlg').showModal();
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rec = { owner_name: $('fOwner').value.trim(), phone: $('fPhone').value.trim(), expires_on: $('fExp').value || null,
    profile: $('fProf').value.trim(), ip: $('fIp').value.trim(), notes: $('fNotes').value.trim(), auto_added: false };
  const user = $('fUser').value.trim();
  if (!editingId && !/^[\w.@\-+ ]{1,64}$/.test(user)) return ($('dErr').textContent = 'اليوزرنيم غير صالح');
  if (rec.ip && !/^[A-Za-z0-9.\-:]+$/.test(rec.ip)) return ($('dErr').textContent = 'عنوان IP غير صالح');
  $('saveBtn').disabled = true;
  const res = editingId ? await db.from('pppoe_subs').update(rec).eq('id', editingId) : await db.from('pppoe_subs').insert({ ...rec, username: user });
  $('saveBtn').disabled = false;
  if (res.error) return ($('dErr').textContent = res.error.code === '23505' ? 'هذا اليوزرنيم مسجّل مسبقاً' : 'تعذر الحفظ: ' + res.error.message);
  $('dlg').close(); toast('تم الحفظ'); await AutoRefresh.now();
});
$('cancelBtn').onclick = () => $('dlg').close();
$('addBtn').onclick = () => openForm(null);
['q', 'fStatus', 'fSort'].forEach((id) => $(id).addEventListener('input', render));

$('list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  const r = b && rows.find((x) => x.id === b.dataset.id);
  if (!r) return;
  if (b.dataset.act === 'edit') return openForm(r);
  if (b.dataset.act === 'del') {
    if (!confirm('حذف هذا المشترك من الصفحة؟\n' + r.username + (r.owner_name ? ' — ' + r.owner_name : '') + '\n(إذا بقي حسابه في المايكروتك سيعاد إضافته تلقائياً)')) return;
    const { error } = await db.from('pppoe_subs').delete().eq('id', r.id);
    if (error) return toast('تعذر الحذف: ' + error.message);
    toast('تم الحذف');
  } else {
    const base = r.expires_on && r.expires_on > today() ? r.expires_on : today(); // التجديد من تاريخ الانتهاء إن لم يكن قد انتهى
    const { error } = await db.from('pppoe_subs').update({ expires_on: addDays(base, 30) }).eq('id', r.id);
    if (error) return toast('تعذر التجديد: ' + error.message);
    toast('تم التجديد حتى ' + fmtDate(addDays(base, 30)));
  }
  await AutoRefresh.now();
});
document.addEventListener('click', (e) => { // اضغط اسماً من «الأعلى استخداماً الآن» لتصفية البطاقة
  const a = e.target.closest('a[data-q]');
  if (!a) return;
  e.preventDefault(); $('q').value = a.dataset.q; render();
});
start();
