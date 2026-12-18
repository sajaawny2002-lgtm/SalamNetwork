'use strict';
const TOP_BTN = 'rangeBtn';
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
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.hotspot ?? 'view');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  show('main');
  await load();
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

const RANGES = [{ h: 24, t: 'آخر 24 ساعة', l: '24 ساعة' }, { h: 168, t: 'آخر 7 أيام', l: '7 أيام' }, { h: 6, t: 'آخر 6 ساعات', l: '6 ساعات' }];
let ri = 0, series = [], latest = null;
let live = null;            // آخر قراءة مباشرة {taken_at, data:{hotspot, pppoe}}
let liveSeenAt = 0, liveErr = '';  // وقت (بساعة هذا الجهاز) آخر تغيّر في taken_at: لا يتأثر باختلاف ساعة الجهاز عن الخادم
const liveFresh = () => !!live && Date.now() - liveSeenAt < 20000;
const liveWhy = () => (liveErr ? '⚠ تعذّرت قراءة جدول live_traffic: ' + liveErr : !live ? '⚪ لا توجد قراءة حية بعد — تأكد من تشغيل traffic.sql ومن عمل py monitor.py --live' : '⚪ غير مباشر — آخر قراءة متوقفة، تأكد أن السكريبت ما زال يعمل');
let COLS = 'taken_at,total,by_iface,traffic'; // يُخفَّض تلقائياً إن لم يُشغَّل traffic.sql بعد
const fmtBytes = (n) => { if (n == null) return '—'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0, v = Number(n); while (v >= 1024 && i < 4) { v /= 1024; i++; } return (i ? v.toFixed(v >= 100 ? 0 : 1) : v) + ' ' + u[i]; };
const fmtRate = (b) => (b == null ? '—' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' Mbps' : (b / 1e3).toFixed(0) + ' Kbps');
const sumTr = (tr, k) => Object.values(tr || {}).reduce((a, v) => a + (v?.[k] || 0), 0);
// الاستهلاك خلال الفترة: مجموع الزيادات الموجبة في عدّادات كل إنترفيس بين لقطتين (انخفاض العدّاد = إعادة تشغيل الراوتر فنحسب قيمته الجديدة)
function usageOver(pts) {
  const out = {}, prev = {};
  for (const p of pts) for (const [k, v] of Object.entries(p.traffic || {})) {
    if (v?.rx_bytes == null || v?.tx_bytes == null) continue;
    const o = (out[k] ??= { rx: 0, tx: 0 });
    if (prev[k]) { o.rx += v.rx_bytes >= prev[k].rx_bytes ? v.rx_bytes - prev[k].rx_bytes : v.rx_bytes; o.tx += v.tx_bytes >= prev[k].tx_bytes ? v.tx_bytes - prev[k].tx_bytes : v.tx_bytes; }
    prev[k] = v;
  }
  return out;
}

async function fetchSeries(hours) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  let all = [];
  for (let from = 0; from < 10000; from += 1000) { // الحد الأقصى للصفحة الواحدة 1000 صف
    const { data, error } = await db.from('hotspot_stats').select(COLS).gte('taken_at', since).order('taken_at', { ascending: true }).range(from, from + 999);
    if (error) throw error;
    all = all.concat(data);
    if (data.length < 1000) break;
  }
  return all;
}

async function load() {
  try {
    let last = await db.from('hotspot_stats').select(COLS).order('taken_at', { ascending: false }).limit(1);
    if (last.error && /traffic/.test(last.error.message)) { COLS = 'taken_at,total,by_iface'; last = await db.from('hotspot_stats').select(COLS).order('taken_at', { ascending: false }).limit(1); }
    if (last.error) throw last.error;
    latest = last.data[0] || null;
    series = await fetchSeries(RANGES[ri].h);
  } catch (e) {
    const missing = /relation|does not exist|schema cache/i.test(e.message || '');
    return show('msg', missing ? 'الجداول غير موجودة: شغّل ملف subscribers.sql في Supabase أولاً.' : 'تعذر التحميل: ' + e.message);
  }
  render();
}

function chartSvg(pts, val = (p) => p.total, fmtV = (v) => String(v), label = 'منحنى عدد المتصلين') {
  if (pts.length < 2) return '<div class="empty">لا توجد بيانات كافية بعد. اترك برنامج المراقبة يعمل لعدة دورات.</div>';
  const W = 600, H = 170, P = 26;
  const t0 = new Date(pts[0].taken_at).getTime(), t1 = new Date(pts[pts.length - 1].taken_at).getTime();
  const max = Math.max(1, ...pts.map(val));
  const x = (p) => P + ((new Date(p.taken_at).getTime() - t0) / Math.max(1, t1 - t0)) * (W - P * 1.4);
  const y = (v) => H - 22 - (v / max) * (H - 40);
  const line = pts.map((p) => `${x(p).toFixed(1)},${y(val(p)).toFixed(1)}`).join(' ');
  const tm = (t) => new Date(t).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    <line x1="${P}" y1="${y(0)}" x2="${W}" y2="${y(0)}" stroke="#1e293b"/><line x1="${P}" y1="${y(max)}" x2="${W}" y2="${y(max)}" stroke="#1e293b" stroke-dasharray="3 4"/>
    <polygon points="${P},${y(0)} ${line} ${x(pts[pts.length - 1]).toFixed(1)},${y(0)}" fill="rgba(56,189,248,.15)"/>
    <polyline points="${line}" fill="none" stroke="#38bdf8" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <text x="2" y="${y(max) - 3}" fill="#94a3b8" font-size="11">${esc(fmtV(max))}</text><text x="2" y="${y(0) + 4}" fill="#94a3b8" font-size="11">0</text>
    <text x="${P}" y="${H - 4}" fill="#94a3b8" font-size="11">${esc(tm(t0))}</text><text x="${W - 4}" y="${H - 4}" text-anchor="end" fill="#94a3b8" font-size="11">${esc(tm(t1))}</text></svg>`;
}

let trNow = {};
// يحدّث الأرقام الحية فقط (دون إعادة بناء البطاقات): من القراءة المباشرة إن كانت حديثة، وإلا من آخر لقطة محفوظة
function updateLive() {
  const f = liveFresh();
  const src = f ? live.data.hotspot || {} : trNow;
  let d = 0, u = 0, any = false;
  const maxD = Math.max(1, ...Object.values(src).map((v) => v?.tx_bps || 0));
  for (const [k, v] of Object.entries(src)) { if (v?.tx_bps != null) { d += v.tx_bps; any = true; } if (v?.rx_bps != null) u += v.rx_bps; }
  $('sDown').textContent = any ? fmtRate(d) : '—';
  $('sUp').textContent = any ? fmtRate(u) : '—';
  document.querySelectorAll('.lv-down').forEach((el) => { el.textContent = fmtRate(src[el.dataset.ifc]?.tx_bps); });
  document.querySelectorAll('.lv-up').forEach((el) => { el.textContent = fmtRate(src[el.dataset.ifc]?.rx_bps); });
  document.querySelectorAll('.lv-bar').forEach((el) => { el.style.width = Math.round(((src[el.dataset.ifc]?.tx_bps || 0) / maxD) * 100) + '%'; });
  const b = $('liveBadge');
  if (f) { b.textContent = `🟢 مباشر — آخر قراءة قبل ${Math.max(0, Math.round((Date.now() - liveSeenAt) / 1000))} ث`; b.style.color = 'var(--ok)'; }
  else { b.textContent = liveWhy() + ' (تُعرض السرعة من آخر فحص محفوظ)'; b.style.color = 'var(--mut)'; }
}
let lastPing = 0;
// نُعلم المراقب أن هناك من يشاهد (يرسل القراءة الحية 45 ثانية بعد كل إعلام)
async function pingLive() {
  if (Date.now() - lastPing < 10000) return;
  lastPing = Date.now();
  try { await db.rpc('live_ping'); } catch (_) { /* قبل تشغيل traffic.sql */ }
}
async function pollLive() {
  if (document.hidden || $('main').classList.contains('hidden')) return;
  pingLive();
  try {
    const { data, error } = await db.from('live_traffic').select('taken_at,data').eq('id', 1).maybeSingle();
    if (error) liveErr = error.message || String(error.code || 'خطأ');
    else { liveErr = ''; if (data) { if (!live || live.taken_at !== data.taken_at) liveSeenAt = Date.now(); live = data; } }
  } catch (e) { liveErr = String(e.message || e); }
  updateLive();
}

function render() {
  const R = RANGES[ri];
  $('rangeBtn').textContent = R.t;
  const old = !latest || stale(latest.taken_at);
  $('stale').classList.toggle('hidden', !old);
  $('stale').textContent = !latest ? 'لا توجد بيانات بعد. شغّل subscribers.sql ثم برنامج المراقبة (monitor.py).'
    : `⏸ المراقبة متوقفة — آخر تحديث ${ago(latest.taken_at)}. الأرقام أدناه قديمة وليست الوضع الحالي.`;
  $('sNow').textContent = latest ? latest.total : '—';
  $('sNow').style.color = old ? 'var(--mut)' : 'var(--ok)';
  const tot = series.map((p) => p.total);
  $('sPeak').textContent = tot.length ? Math.max(...tot) : '—';
  $('sAvg').textContent = tot.length ? Math.round(tot.reduce((a, b) => a + b, 0) / tot.length) : '—';
  $('sPeakL').textContent = `أعلى عدد (${R.l})`; $('sAvgL').textContent = `المتوسط (${R.l})`;
  $('upd').textContent = latest ? `آخر تحديث: ${fmtTs(latest.taken_at)} (${ago(latest.taken_at)})` : '';
  const metric = $('chartMetric').value;
  $('chartT').textContent = `${metric === 'down' ? 'التحميل الإجمالي (Mbps)' : metric === 'up' ? 'الرفع الإجمالي (Mbps)' : 'عدد المتصلين'} — ${R.t}`;
  $('chart').innerHTML = metric === 'users' ? chartSvg(series)
    : chartSvg(series.filter((p) => p.traffic && Object.keys(p.traffic).length), (p) => sumTr(p.traffic, metric === 'down' ? 'tx_bps' : 'rx_bps'), fmtRate, 'منحنى السرعة');
  trNow = latest?.traffic || {};
  $('sDown').textContent = fmtRate(sumTr(trNow, 'tx_bps') || (Object.values(trNow).some((v) => v?.tx_bps != null) ? 0 : null));
  $('sUp').textContent = fmtRate(sumTr(trNow, 'rx_bps') || (Object.values(trNow).some((v) => v?.rx_bps != null) ? 0 : null));
  const usage = usageOver(series);
  const uDown = Object.values(usage).reduce((a, v) => a + v.tx, 0), uUp = Object.values(usage).reduce((a, v) => a + v.rx, 0);
  $('sUseL').textContent = `استهلاك ${R.l}`;
  $('sUse').textContent = Object.keys(usage).length ? `⬇ ${fmtBytes(uDown)}  ⬆ ${fmtBytes(uUp)}` : '—';

  const cur = latest?.by_iface || {};
  const peaks = {};
  for (const p of series) for (const [k, v] of Object.entries(p.by_iface || {})) peaks[k] = Math.max(peaks[k] || 0, v);
  const names = [...new Set([...Object.keys(cur), ...Object.keys(peaks)])].sort((a, b) => (cur[b] || 0) - (cur[a] || 0) || a.localeCompare(b, 'en', { numeric: true }));
  $('sIfs').textContent = Object.values(cur).filter((v) => v > 0).length;
  const total = Math.max(1, latest?.total || 0);
  $('list').innerHTML = names.length ? names.map((n) => `<article class="card">
      <div class="row"><h3 class="ip">${esc(n)}</h3><span class="big" style="font-size:1.5rem;${old ? 'color:var(--mut)' : ''}">${cur[n] ?? 0}</span></div>
      <div class="bar" aria-hidden="true"><i style="width:${Math.round(((cur[n] || 0) / total) * 100)}%"></i></div>
      <div class="row"><span>نسبة من الإجمالي</span><span>${Math.round(((cur[n] || 0) / total) * 100)}%</span></div>
      <div class="row"><span>أعلى عدد (${esc(R.l)})</span><span>${peaks[n] ?? 0}</span></div>
      <div class="row"><span>⬇ تحميل الآن</span><span dir="ltr" class="lv-down" data-ifc="${esc(n)}">—</span></div>
      <div class="row"><span>⬆ رفع الآن</span><span dir="ltr" class="lv-up" data-ifc="${esc(n)}">—</span></div>
      <div class="bar" aria-hidden="true"><i class="lv-bar" data-ifc="${esc(n)}" style="width:0%;background:var(--ok)"></i></div>
      ${usage[n] ? `<div class="row"><span>📊 استهلاك ${esc(R.l)}</span><span dir="ltr">⬇ ${esc(fmtBytes(usage[n].tx))} · ⬆ ${esc(fmtBytes(usage[n].rx))}</span></div>` : ''}</article>`).join('')
    : '<div class="empty" style="grid-column:1/-1">لا توجد بيانات للإنترفيسات بعد.</div>';
  updateLive();
}

$('chartMetric').addEventListener('input', render);
$('rangeBtn').onclick = async () => { ri = (ri + 1) % RANGES.length; await load(); };
// تحديث تزايدي: نجلب اللقطات الجديدة فقط بدل إعادة تحميل الفترة كاملة كل دقيقة (توفير للـ egress)
async function refresh() {
  if (document.hidden || $('main').classList.contains('hidden')) return;
  if (!series.length) return load();
  const { data, error } = await db.from('hotspot_stats').select(COLS).gt('taken_at', series[series.length - 1].taken_at).order('taken_at', { ascending: true }).limit(1000);
  if (error || !data.length) return;
  const cutoff = Date.now() - RANGES[ri].h * 3600e3;
  series = series.concat(data).filter((p) => new Date(p.taken_at).getTime() >= cutoff);
  latest = data[data.length - 1];
  render();
}
setInterval(refresh, 60000);
setInterval(pollLive, 3000);
start().then(pollLive);
