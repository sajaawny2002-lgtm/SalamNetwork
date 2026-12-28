'use strict';
const TOP_BTN = 'notifBtn';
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
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.alerts ?? 'view');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  await AutoRefresh.start({ db, show, load, source: () => ({ label: 'آخر فحص للشبكة', ts: scanAt }) });
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});


const SEV = { critical: 'حرج', warning: 'تنبيه', info: 'معلومة' };
const DAY = 864e5;
let events = [], seenAt = null, maxId = null, tab = 'now', scanAt = null;
let missed = false; // تعذّر تحميل جزء من البيانات: لا نقول «لا توجد مشاكل»

// يحاول تحميل جدول؛ إذا مُنع (لا صلاحية) أو غير موجود يرجع null بصمت، وأي خطأ آخر (كانقطاع الشبكة) يُسجَّل في missed
async function tryQ(q) {
  try {
    const { data, error } = await q;
    if (error && !['42501', '42P01', 'PGRST205'].includes(error.code)) missed = true;
    return error ? null : data;
  } catch (_) { missed = true; return null; }
}

const list = (arr, fmt, page, n = 8) => `<ul>${arr.slice(0, n).map((x) => `<li>${fmt(x)}</li>`).join('')}</ul>${arr.length > n ? `<a href="${page}">عرض الكل (${arr.length}) ←</a>` : ''}`;
const rHref = (ip) => 'routers.html?ip=' + encodeURIComponent(ip);
const pHref = (u) => 'pppoe.html?user=' + encodeURIComponent(u);
const rLabel = (r) => `<a href="${rHref(r.ip)}">${esc(r.location && !r.location.startsWith('جهاز جديد') ? r.location : r.model && r.model !== 'غير محدد' ? r.model : 'جهاز بلا اسم')} <span class="ip">${esc(r.ip)}</span></a>`;

async function computeNow() {
  const groups = [];
  const st = await tryQ(db.from('monitor_state').select('ccr_last_ping,last_scan_at').eq('id', 1).maybeSingle());
  scanAt = st?.last_scan_at || null;
  const stalePing = st ? stale(st.ccr_last_ping) : false;
  const staleScan = !!st && !stalePing && stale(st.last_scan_at);
  if (staleScan) groups.push({ sev: 'crit', t: 'فحص الراوترات متأخر', body: `<div class="note">الـ CCR متصل لكن آخر فحص للراوترات ${st.last_scan_at ? esc(ago(st.last_scan_at)) : 'لم يصل بعد'}. راجع نافذة برنامج المراقبة على جهازك.</div>` });
  if (st && stalePing) groups.push({ sev: 'crit', t: 'المراقبة متوقفة', body: `<div class="note">${st.ccr_last_ping ? 'آخر نبضة ' + esc(ago(st.ccr_last_ping)) : 'لم تصل أي نبضة بعد'}. إما أن برنامج المراقبة متوقف على جهازك، أو انقطع الاتصال بالـ CCR. حالات الراوترات أدناه قد لا تكون حديثة.</div>` });

  const net = await tryQ(db.from('net_state').select('taken_at,data,st').eq('id', 1).maybeSingle());
  if (net && Date.now() - new Date(net.taken_at) < 6 * 60000) {
    const iss = netIssues(net), sev = iss.some((x) => x.sev === 'crit') ? 'crit' : 'warn';
    if (iss.length) groups.push({ sev, t: `صحة الشبكة (${iss.length})`, body: `<ul>${iss.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul><a href="health.html">افتح صحة الشبكة ←</a>` });
  }

  const routers = await tryQ(db.from('routers').select('*').limit(2000));
  if (routers) {
    const down = routers.filter((r) => r.online === false && r.ip && (r.down_alerted || !r.last_seen || stale(r.last_seen))); // المؤكد انقطاعها فقط، كصفحة الراوترات
    if (down.length && !stalePing && !staleScan) groups.push({ sev: 'crit', t: `راوترات منقطعة (${down.length})`, body: list(down.sort((a, b) => String(a.last_seen || '').localeCompare(String(b.last_seen || ''))), (r) => `${rLabel(r)} — آخر ظهور ${r.last_seen ? esc(ago(r.last_seen)) : 'غير معروف'}`, 'routers.html') });
    const fault = routers.filter((r) => r.status === 'fault'); // حالة العطل المسجّلة (وليس نص نوع العطل: «لا يوجد» قيمة سليمة)
    if (fault.length) groups.push({ sev: 'warn', t: `راوترات فيها عطل مسجّل (${fault.length})`, body: list(fault, (r) => `${rLabel(r)} — ${esc(r.fault_type && r.fault_type !== 'لا يوجد' ? r.fault_type : 'نوع العطل غير محدد')}`, 'routers.html') });
    const unnamed = routers.filter((r) => r.auto_added && String(r.location || '').startsWith('جهاز جديد'));
    if (unnamed.length) groups.push({ sev: 'info', t: `أجهزة جديدة تحتاج تسمية (${unnamed.length})`, body: list(unnamed, (r) => `<a href="${rHref(r.ip)}"><span class="ip">${esc(r.ip)}</span></a>${r.iface && r.iface !== '-' ? ' على ' + esc(r.iface) : ''}`, 'routers.html') });
    const old = routers.filter((r) => r.last_maintenance && (Date.now() - new Date(r.last_maintenance + 'T00:00:00').getTime()) / DAY > 180);
    if (old.length) groups.push({ sev: 'warn', t: `صيانتها أقدم من 6 أشهر (${old.length})`, body: list(old.sort((a, b) => a.last_maintenance.localeCompare(b.last_maintenance)), (r) => `${rLabel(r)} — ${esc(r.last_maintenance)}`, 'routers.html') });
  }

  const subs = await tryQ(db.from('pppoe_subs').select('username,owner_name,expires_on,disabled').not('expires_on', 'is', null).limit(5000));
  if (subs) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const left = (s) => Math.round((new Date(s.expires_on + 'T00:00:00') - today) / DAY);
    const nm = (s) => `<a href="${pHref(s.username)}">${esc(s.owner_name || s.username)}${s.owner_name ? ` <span class="ip">${esc(s.username)}</span>` : ''}</a>`;
    const act = subs.filter((s) => !s.disabled);
    const exp = act.filter((s) => left(s) < 0 && left(s) >= -30).sort((a, b) => b.expires_on.localeCompare(a.expires_on));
    const soon = act.filter((s) => left(s) >= 0 && left(s) <= 3).sort((a, b) => a.expires_on.localeCompare(b.expires_on));
    if (exp.length) groups.push({ sev: 'warn', t: `اشتراكات PPPoE منتهية خلال آخر 30 يوماً (${exp.length})`, body: list(exp, (s) => `${nm(s)} — منذ ${-left(s)} يوم`, 'pppoe.html') });
    if (soon.length) groups.push({ sev: 'warn', t: `اشتراكات PPPoE تنتهي خلال 3 أيام (${soon.length})`, body: list(soon, (s) => `${nm(s)} — ${left(s) === 0 ? 'اليوم' : 'بعد ' + left(s) + ' يوم'}`, 'pppoe.html') });
  }
  return groups;
}

function renderNow(groups) {
  const crit = groups.filter((g) => g.sev === 'crit').length;
  $('cNow').textContent = groups.length ? `(${groups.length})` : '';
  $('nowList').innerHTML = groups.length ? groups.map((g) => `<div class="grp ${g.sev}"><h3>${g.t}</h3>${g.body}</div>`).join('')
    : missed ? '' : '<div class="empty">لا توجد مشاكل تحتاج انتباهك الآن.</div>';
  $('stale').textContent = 'تعذّر تحميل جزء من البيانات، فقد لا تكون القائمة أدناه كاملة.';
  $('stale').classList.toggle('hidden', !missed);
  return crit;
}

// يحوّل عناوين IP (وأسماء مشتركي PPPoE في الملخص) داخل نص الحدث إلى روابط تفتح بياناتها للتعديل
function linkify(text, kind) {
  const t = esc(text);
  if (kind.startsWith('router') || kind === 'ccr_up') return t.replace(/\b((?:\d{1,3}\.){3}\d{1,3})\b/g, '<a href="routers.html?ip=$1">$1</a>');
  if (kind === 'pppoe_digest') {
    return t.split('\n').map((l) => {
      const m = l.match(/^• (.*?) \(([^()]+)\) — /) || l.match(/^• (.*?) — /);
      if (!m) return l;
      const user = m[2] || m[1];
      return l.replace(m[1] + (m[2] ? ' (' + m[2] + ')' : ''), `<a href="${pHref(user.replace(/&amp;/g, '&'))}">${m[1]}${m[2] ? ' (' + m[2] + ')' : ''}</a>`);
    }).join('\n');
  }
  return t;
}

function renderLog() {
  const f = $('fLog').value;
  const unread = (e) => !seenAt || new Date(e.created_at) > new Date(seenAt);
  const shown = events.filter((e) => (f === 'unread' ? unread(e) : f === 'critical' ? e.severity === 'critical' : true));
  const n = events.filter(unread).length;
  $('cLog').textContent = n ? `(${n} جديد)` : '';
  $('logList').innerHTML = shown.length ? shown.map((e) => `<div class="ev ${esc(e.severity)} ${unread(e) ? 'unread' : ''}">
      <b>${linkify(e.title, e.kind)}</b>${e.body ? `<pre>${linkify(e.body, e.kind)}</pre>` : ''}
      <small><span class="sev">${esc(SEV[e.severity] || '')}</span> · ${esc(fmtTs(e.created_at))} (${esc(ago(e.created_at))})</small></div>`).join('')
    : '<div class="empty">لا توجد تنبيهات هنا.</div>';
}

function browserNotify(fresh) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  for (const e of fresh.slice(0, 3)) { try { new Notification(e.title, { body: (e.body || '').slice(0, 160), tag: 'alert-' + e.id }); } catch (_) { /* تجاهل */ } }
}

async function load() {
  missed = false;
  const [groups, ev, stt] = await Promise.all([
    computeNow(),
    db.from('alerts').select('*').order('created_at', { ascending: false }).limit(200),
    tryQ(db.from('user_alert_state').select('seen_at').maybeSingle())
  ]);
  if (ev.error) {
    const missing = /relation|does not exist|schema cache/i.test(ev.error.message);
    throw new Error(missing ? 'جدول التنبيهات غير موجود: شغّل ملف alerts.sql في Supabase أولاً.' : 'تعذر التحميل: ' + ev.error.message);
  }
  events = ev.data;
  seenAt = stt?.seen_at || null;
  const top = events.length ? events[0].id : 0;
  if (maxId !== null && top > maxId) browserNotify(events.filter((e) => e.id > maxId));
  maxId = top;
  renderNow(groups);
  renderLog();
}

function setTab(t) {
  tab = t;
  $('paneNow').classList.toggle('hidden', t !== 'now');
  $('paneLog').classList.toggle('hidden', t !== 'log');
  $('tabNow').classList.toggle('on', t === 'now');
  $('tabLog').classList.toggle('on', t === 'log');
}
$('tabNow').onclick = () => setTab('now');
$('tabLog').onclick = () => setTab('log');
$('fLog').addEventListener('input', renderLog);
$('readBtn').onclick = async () => {
  const { data } = await db.auth.getSession();
  const { error } = await db.from('user_alert_state').upsert({ user_id: data.session.user.id, seen_at: new Date().toISOString() });
  if (error) return toast('تعذر الحفظ: ' + error.message);
  seenAt = new Date().toISOString(); renderLog(); window.SideNav?.badge(0); toast('تم');
};
if ('Notification' in window && Notification.permission === 'default') {
  $('notifBtn').onclick = async () => { const p = await Notification.requestPermission(); toast(p === 'granted' ? 'سيصلك إشعار من المتصفح أثناء فتح هذه الصفحة' : 'لم يُسمح بالإشعارات'); $('notifBtn').remove(); };
} else { $('notifBtn').remove(); }
// والصفحة مخفية: نفحص التنبيهات الجديدة فقط كل دقيقتين، وفقط إن فُعّلت إشعارات المتصفح
setInterval(async () => {
  if (!document.hidden || maxId === null || !('Notification' in window) || Notification.permission !== 'granted') return;
  const fresh = await tryQ(db.from('alerts').select('id,title,body').gt('id', maxId).order('id', { ascending: false }).limit(20));
  if (fresh?.length) { maxId = fresh[0].id; browserNotify(fresh); }
}, 120000);
start();
