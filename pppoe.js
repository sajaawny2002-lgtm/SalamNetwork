'use strict';
const TOP_BTN = 'addBtn';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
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
function ago(ts) {
  const m = Math.max(0, Math.round((Date.now() - new Date(ts).getTime()) / 60000));
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 48) return `قبل ${h} ساعة` + (m % 60 ? ` و${m % 60} دقيقة` : '');
  return `قبل ${Math.floor(h / 24)} يوم`;
}
const fmtTs = (ts) => new Date(ts).toLocaleString('ar-EG-u-nu-latn');
const stale = (ts) => !ts || (Date.now() - new Date(ts).getTime()) / 60000 > STALE_MIN;
async function start() {
  if (!db) return show('msg', 'تعذر تحميل مكتبة Supabase، تحقق من الاتصال بالإنترنت.');
  const { data } = await db.auth.getSession();
  if (!data.session) return show('login');
  let { data: role, error } = await db.from('user_roles').select('role, perms').eq('user_id', data.session.user.id).maybeSingle();
  if (error && /perms/.test(error.message)) ({ data: role, error } = await db.from('user_roles').select('role').eq('user_id', data.session.user.id).maybeSingle()); // قبل permissions.sql
  if (error) return show('msg', 'تعذر التحقق من الصلاحية: ' + error.message);
  if (!['owner', 'employee'].includes(role?.role)) return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.pppoe ?? 'edit');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  show('main');
  await load();
  openFromLink();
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
let live = null; // آخر قراءة مباشرة
let liveSeenAt = 0, liveErr = '';  // وقت (بساعة هذا الجهاز) آخر تغيّر في taken_at: لا يتأثر باختلاف ساعة الجهاز عن الخادم
const liveFresh = () => !!live && Date.now() - liveSeenAt < 20000;
const liveWhy = () => (liveErr ? '⚠ تعذّرت قراءة جدول live_traffic: ' + liveErr : !live ? '⚪ لا توجد قراءة حية بعد — تأكد من تشغيل traffic.sql ومن عمل py monitor.py --live' : '⚪ غير مباشر — آخر قراءة متوقفة، تأكد أن السكريبت ما زال يعمل');
// سرعة المشترك: من القراءة المباشرة إن كانت حديثة (التحميل=tx والرفع=rx)، وإلا من آخر فحص محفوظ
function speedOf(r) {
  if (liveFresh()) { const v = (live.data.pppoe || {})[r.username]; return v ? { up: v[0], down: v[1] } : null; }
  return r.tx_bps != null || r.rx_bps != null ? { up: r.rx_bps, down: r.tx_bps } : null;
}
function updateLive() {
  const f = liveFresh();
  document.querySelectorAll('[data-spd]').forEach((el) => {
    const r = rows.find((x) => x.username === el.dataset.spd); const v = r && speedOf(r);
    el.textContent = v ? `⬇ ${fmtRate(v.down) || '—'} · ⬆ ${fmtRate(v.up) || '—'}` : '—';
  });
  const b = $('liveBadge');
  if (b) { b.textContent = f ? `🟢 مباشر — آخر قراءة قبل ${Math.max(0, Math.round((Date.now() - liveSeenAt) / 1000))} ث` : liveWhy(); b.style.color = f ? 'var(--ok)' : 'var(--mut)'; }
  const top = f ? Object.entries(live.data.pppoe || {}).map(([u, v]) => ({ u, d: v[1], up: v[0] })).filter((x) => x.d + x.up > 0).sort((a, b2) => (b2.d + b2.up) - (a.d + a.up)).slice(0, 5) : [];
  $('topNow').innerHTML = top.length ? '🔥 الأعلى استخداماً الآن: ' + top.map((x) => { const r = rows.find((y) => y.username === x.u); return `<a href="#" data-q="${esc(x.u)}">${esc(r?.owner_name || x.u)}</a> <span dir="ltr">⬇${esc(fmtRate(x.d) || '—')}</span>`; }).join(' · ') : '';
}
let lastPing = 0;
// نُعلم المراقب أن هناك من يشاهد (يرسل القراءة الحية 45 ثانية بعد كل إعلام)
async function pingLive() {
  if (Date.now() - lastPing < 10000) return;
  lastPing = Date.now();
  try { await db.rpc('live_ping'); } catch (_) { /* قبل تشغيل traffic.sql */ }
}
async function pollLive() {
  if (document.hidden || $('main').classList.contains('hidden') || $('dlg').open) return;
  pingLive();
  try {
    const { data, error } = await db.from('live_traffic').select('taken_at,data').eq('id', 1).maybeSingle();
    if (error) liveErr = error.message || String(error.code || 'خطأ');
    else { liveErr = ''; if (data) { if (!live || live.taken_at !== data.taken_at) liveSeenAt = Date.now(); live = data; } }
  } catch (e) { liveErr = String(e.message || e); }
  if ($('fSort').value === 'speed') render(); else updateLive();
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
const isStale = () => stale(state?.ccr_last_ping);
const eff = (r) => (isStale() ? null : r.online);

async function load() {
  const { data, error } = await db.from('pppoe_subs').select('*').order('created_at', { ascending: false }).limit(5000);
  if (error) {
    const missing = /relation|does not exist|schema cache/i.test(error.message);
    return show('msg', missing ? 'جدول المشتركين غير موجود: شغّل ملف subscribers.sql في Supabase أولاً.' : 'تعذر التحميل: ' + error.message);
  }
  rows = data;
  const st = await db.from('monitor_state').select('ccr_last_ping').eq('id', 1).maybeSingle();
  state = st.error ? null : st.data;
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
  $('stale').textContent = `⏸ المراقبة متوقفة${state?.ccr_last_ping ? ' — آخر نبضة ' + ago(state.ccr_last_ping) : ''}. حالة الاتصال والـ IP غير محدّثة.`;
  $('sTotal').textContent = rows.length;
  $('sOn').textContent = rows.filter((r) => eff(r) === true).length;
  $('sOff').textContent = rows.filter((r) => eff(r) === false).length;
  $('sSoon').textContent = rows.filter((r) => dl(r) !== null && dl(r) >= 0 && dl(r) <= 7).length;
  $('sExp').textContent = rows.filter((r) => dl(r) !== null && dl(r) < 0).length;
  $('sNoName').textContent = rows.filter((r) => !r.owner_name).length;
  const mu = rows.reduce((a, r) => { const u = monthUse(r); return { d: a.d + u.down, u: a.u + u.up }; }, { d: 0, u: 0 });
  $('sUse').textContent = mu.d + mu.u ? `⬇ ${fmtBytes(mu.d)}  ⬆ ${fmtBytes(mu.u)}` : '—';

  $('list').innerHTML = list.length ? list.map((r) => {
    const on = eff(r);
    return `<article class="card ${dl(r) !== null && dl(r) < 0 ? 'fault' : ''}">
      <div class="row"><h3><span class="dot ${on === true ? 'on' : on === false ? 'off' : ''}" title="${on === true ? 'متصل' : on === false ? 'غير متصل' : isStale() ? 'المراقبة متوقفة' : 'لم يُفحص'}"></span><span class="ip">${esc(r.username)}</span></h3>${expBadge(r)}</div>
      <div class="row"><span>👤 صاحب الاشتراك</span><span style="${r.owner_name ? '' : 'color:var(--warn)'}">${esc(r.owner_name) || 'غير مسجّل — عدّل الاسم'}</span></div>
      ${r.phone ? `<div class="row"><span>📞 الهاتف</span><span class="ip">${esc(r.phone)}</span></div>` : ''}
      <div class="row"><span>🌐 IP</span><span class="ip">${esc(r.ip) || '—'}</span></div>
      ${r.profile ? `<div class="row"><span>📦 الباقة</span><span class="ip">${esc(r.profile)}</span></div>` : ''}
      ${on === true ? `<div class="row"><span>⚡ السحب الآن</span><span dir="ltr" data-spd="${esc(r.username)}">—</span></div>` : ''}
      ${r.month_key ? `<div class="row"><span>📊 استهلاك هذا الشهر</span><span dir="ltr">⬇ ${esc(fmtBytes(monthUse(r).down))} · ⬆ ${esc(fmtBytes(monthUse(r).up))}</span></div>` : ''}
      ${Number(r.tx_total || 0) + Number(r.rx_total || 0) > 0 ? `<div class="row"><span>Σ الإجمالي منذ بدء التتبع</span><span dir="ltr">⬇ ${esc(fmtBytes(r.tx_total))} · ⬆ ${esc(fmtBytes(r.rx_total))}</span></div>` : ''}
      <div class="row"><span>📅 ينتهي في</span><span>${esc(fmtDate(r.expires_on))}</span></div>
      <div class="row ${on === false ? 'off-txt' : ''}"><span>${on === true ? '🟢 متصل منذ' : on === false ? '⛔ آخر اتصال' : '📶 آخر ظهور'}</span><span>${on === true ? esc(r.uptime || 'الآن') : r.last_seen ? esc(ago(r.last_seen)) : 'غير معروف'}</span></div>
      ${r.disabled ? '<div><span class="badge exp">معطّل في المايكروتك</span></div>' : ''}
      ${r.notes ? `<div class="note">${esc(r.notes)}</div>` : ''}
      ${canEdit ? `<div class="acts">
        <button class="btn sm sec" data-act="edit" data-id="${esc(r.id)}">تعديل</button>
        <button class="btn sm sec" data-act="renew" data-id="${esc(r.id)}">＋ تجديد 30 يوم</button>
        <button class="btn sm danger" data-act="del" data-id="${esc(r.id)}">حذف</button>
      </div>` : ''}</article>`;
  }).join('') : '<div class="empty" style="grid-column:1/-1">لا يوجد مشتركون مطابقون. تُضاف الحسابات تلقائياً عند تشغيل برنامج المراقبة، أو اضغط «إضافة مشترك».</div>';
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
  $('dlg').close(); toast('تم الحفظ'); await load();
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
  await load();
});
setInterval(() => { if (!document.hidden && !$('main').classList.contains('hidden') && !$('dlg').open) load(); }, 120000); // كل دقيقتين وليس والتبويب مخفي
setInterval(pollLive, 3000);
document.addEventListener('click', (e) => { // اضغط اسماً من «الأعلى استخداماً الآن» لتصفية البطاقة
  const a = e.target.closest('a[data-q]');
  if (!a) return;
  e.preventDefault(); $('q').value = a.dataset.q; render();
});
start().then(pollLive);
