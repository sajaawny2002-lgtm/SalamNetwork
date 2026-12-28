'use strict';
const TOP_BTN = 'rangeBtn';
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
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.hotspot ?? 'view');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  await AutoRefresh.start({ db, show, load, source: () => ({ label: 'آخر فحص للهوتسبوت', ts: latest?.taken_at }), onFirst: () => { render(); live.poll(); } });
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
let ri = 0, series = [], latest = null, loadedRange = -1; // loadedRange: الفترة المحمّلة في series
const live = LiveTraffic(db, () => updateLive()); // القراءة المباشرة (refresh.js)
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

// قراءة سجّلت اسم خادم الهوتسبوت (hs-ether1) بدل الإنترفيس (ether1): نجمعها مع إنترفيسها
const fixNames = (p) => {
  const b = p.by_iface || {};
  if (!Object.keys(b).some((k) => k.startsWith('hs-'))) return p;
  const out = {};
  for (const [k, v] of Object.entries(b)) { const n = k.replace(/^hs-/, ''); out[n] = (out[n] || 0) + v; }
  return { ...p, by_iface: out };
};

async function fetchSeries(hours) {
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  let all = [];
  for (let from = 0; from < 10000; from += 1000) { // الحد الأقصى للصفحة الواحدة 1000 صف
    const { data, error } = await db.from('hotspot_stats').select(COLS).gte('taken_at', since).order('taken_at', { ascending: true }).range(from, from + 999);
    if (error) throw error;
    all = all.concat(data.map(fixNames));
    if (data.length < 1000) break;
  }
  return all;
}

async function load() {
  const r = ri;
  try {
    if (loadedRange === r && series.length) { // تحديث تزايدي: اللقطات الجديدة فقط بدل الفترة كاملة (توفير للـ egress)
      const { data, error } = await db.from('hotspot_stats').select(COLS).gt('taken_at', series[series.length - 1].taken_at).order('taken_at', { ascending: true }).limit(1000);
      if (error) throw error;
      const cutoff = Date.now() - RANGES[r].h * 3600e3;
      if (data.length) latest = fixNames(data[data.length - 1]);
      series = series.concat(data.map(fixNames)).filter((p) => new Date(p.taken_at).getTime() >= cutoff);
      return render(); // حتى دون لقطات جديدة: ليظهر تنبيه توقف المراقبة في وقته
    }
    let last = await db.from('hotspot_stats').select(COLS).order('taken_at', { ascending: false }).limit(1);
    if (last.error && /traffic/.test(last.error.message)) { COLS = 'taken_at,total,by_iface'; last = await db.from('hotspot_stats').select(COLS).order('taken_at', { ascending: false }).limit(1); }
    if (last.error) throw last.error;
    const s = await fetchSeries(RANGES[r].h);
    latest = s[s.length - 1] || last.data[0] || null;
    series = s; loadedRange = r;
  } catch (e) {
    const missing = /relation|does not exist|schema cache/i.test(e.message || '');
    throw new Error(missing ? 'الجداول غير موجودة: شغّل ملف subscribers.sql في Supabase أولاً.' : 'تعذر التحميل: ' + e.message);
  }
  render();
}

function chartSvg(pts, val = (p) => p.total, fmtV = (v) => String(v), label = 'منحنى عدد المتصلين') {
  if (pts.length < 2) return '<div class="empty">لا توجد بيانات كافية بعد. اترك برنامج المراقبة يعمل لعدة دورات.</div>';
  const W = Math.max(280, $('chart').clientWidth || 600), H = 220, P = 48;
  const t0 = new Date(pts[0].taken_at).getTime(), t1 = new Date(pts[pts.length - 1].taken_at).getTime();
  const max = Math.max(1, ...pts.map(val));
  const x = (p) => P + ((new Date(p.taken_at).getTime() - t0) / Math.max(1, t1 - t0)) * (W - P * 1.4);
  const y = (v) => H - 22 - (v / max) * (H - 40);
  const line = pts.map((p) => `${x(p).toFixed(1)},${y(val(p)).toFixed(1)}`).join(' ');
  const long = t1 - t0 > 26 * 3600e3; // فترة أطول من يوم: نعرض التاريخ أيضاً
  const tm = (t) => new Date(t).toLocaleString('ar-EG-u-nu-latn', { ...(long ? { month: 'numeric', day: 'numeric' } : {}), hour: '2-digit', minute: '2-digit' });
  const top = y(max), base = y(0), end = x(pts[pts.length - 1]).toFixed(1);
  chartHit = { pts, x, y, val, fmtV, W };
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    ${[0, .5, 1].map((k) => `<line class="gl" x1="${P}" y1="${y(max * k)}" x2="${W}" y2="${y(max * k)}"/><text x="${P - 8}" y="${y(max * k) + 4}" text-anchor="end">${esc(fmtV(k === .5 && max < 1000 ? Math.round(max / 2) : max * k))}</text>`).join('')}
    <polygon class="ar" points="${P},${base} ${line} ${end},${base}"/>
    <polyline class="ln" points="${line}"/>
    <text x="${P}" y="${H - 4}">${esc(tm(t0))}</text><text x="${W - 4}" y="${H - 4}" text-anchor="end">${esc(tm(t1))}</text>
    <g id="cur" visibility="hidden"><line class="cur" y1="${top}" y2="${base}"/><circle class="pt" r="4.5"/></g></svg>`;
}
let chartHit = null;
// المرور على المنحنى (أو لمسه) يعرض القيمة ووقتها
function chartPoint(e) {
  const svg = $('chart').querySelector('svg');
  if (!svg || !chartHit) return;
  const g = svg.querySelector('#cur'), { pts, x, y, val, fmtV, W } = chartHit;
  if (e.type === 'pointerleave') { g.setAttribute('visibility', 'hidden'); $('chartV').textContent = ''; return; }
  const b = svg.getBoundingClientRect(), mx = ((e.clientX - b.left) / b.width) * W;
  const p = pts.reduce((m, q) => (Math.abs(x(q) - mx) < Math.abs(x(m) - mx) ? q : m));
  g.setAttribute('visibility', 'visible');
  g.children[0].setAttribute('x1', x(p)); g.children[0].setAttribute('x2', x(p));
  g.children[1].setAttribute('cx', x(p)); g.children[1].setAttribute('cy', y(val(p)));
  $('chartV').textContent = `${fmtV(val(p))}، ${new Date(p.taken_at).toLocaleString('ar-EG-u-nu-latn', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}
['pointermove', 'pointerdown', 'pointerleave'].forEach((t) => $('chart').addEventListener(t, chartPoint));
let rsz; window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(() => { if (latest) render(); }, 200); });

let trNow = {};
// يحدّث الأرقام الحية فقط (دون إعادة بناء البطاقات): من القراءة المباشرة إن كانت حديثة، وإلا من آخر لقطة محفوظة
function updateLive() {
  const src = live.fresh() ? live.data('hotspot') : trNow;
  let d = 0, u = 0, any = false;
  const maxD = Math.max(1, ...Object.values(src).map((v) => v?.tx_bps || 0));
  for (const [k, v] of Object.entries(src)) { if (v?.tx_bps != null) { d += v.tx_bps; any = true; } if (v?.rx_bps != null) u += v.rx_bps; }
  $('sDown').textContent = any ? fmtRate(d) : '—';
  $('sUp').textContent = any ? fmtRate(u) : '—';
  document.querySelectorAll('.lv-down').forEach((el) => { el.textContent = fmtRate(src[el.dataset.ifc]?.tx_bps); });
  document.querySelectorAll('.lv-up').forEach((el) => { el.textContent = fmtRate(src[el.dataset.ifc]?.rx_bps); });
  document.querySelectorAll('.lv-bar').forEach((el) => { el.style.width = Math.round(((src[el.dataset.ifc]?.tx_bps || 0) / maxD) * 100) + '%'; });
  live.badge();
}

function render() {
  const R = RANGES[ri];
  $('rangeBtn').textContent = R.t;
  const old = !latest || stale(latest.taken_at);
  $('stale').classList.toggle('hidden', !old);
  $('stale').textContent = !latest ? 'لا توجد بيانات بعد. شغّل subscribers.sql ثم برنامج المراقبة (monitor.py).'
    : `فحص الهوتسبوت متوقف، آخر فحص ${ago(latest.taken_at)}. الأرقام أدناه قديمة وليست الوضع الحالي.`;
  $('sNow').textContent = latest ? latest.total : '—';
  $('sNow').style.color = old ? 'var(--mut)' : 'var(--ok)';
  const tot = series.map((p) => p.total);
  $('sPeak').textContent = tot.length ? Math.max(...tot) : '—';
  $('sAvg').textContent = tot.length ? Math.round(tot.reduce((a, b) => a + b, 0) / tot.length) : '—';
  $('sPeakL').textContent = `أعلى عدد (${R.l})`; $('sAvgL').textContent = `المتوسط (${R.l})`;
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
  $('sUse').textContent = Object.keys(usage).length ? `↓ ${fmtBytes(uDown)}` : '—';

  const cur = latest?.by_iface || {};
  const peaks = {};
  for (const p of series) for (const [k, v] of Object.entries(p.by_iface || {})) peaks[k] = Math.max(peaks[k] || 0, v);
  const names = [...new Set([...Object.keys(cur), ...Object.keys(peaks)])].sort((a, b) => (cur[b] || 0) - (cur[a] || 0) || a.localeCompare(b, 'en', { numeric: true }));
  $('sIfs').textContent = `(${Object.values(cur).filter((v) => v > 0).length} فيها مستخدمون)`;
  const total = Math.max(1, latest?.total || 0);
  $('list').innerHTML = names.length ? names.map((n) => `<article class="card">
      <div class="row"><h3 class="ip">${esc(n)}</h3><span class="big" style="${old ? 'color:var(--mut)' : ''}">${cur[n] ?? 0}</span></div>
      <div class="bar" aria-hidden="true"><i style="width:${Math.round(((cur[n] || 0) / total) * 100)}%"></i></div>
      <div class="row"><span>نسبة من الإجمالي</span><span>${Math.round(((cur[n] || 0) / total) * 100)}%</span></div>
      <div class="row"><span>أعلى عدد (${esc(R.l)})</span><span>${peaks[n] ?? 0}</span></div>
      <div class="row"><span>التحميل الآن</span><span dir="ltr" class="lv-down" data-ifc="${esc(n)}">—</span></div>
      <div class="row"><span>الرفع الآن</span><span dir="ltr" class="lv-up" data-ifc="${esc(n)}">—</span></div>
      <div class="bar" aria-hidden="true"><i class="lv-bar" data-ifc="${esc(n)}" style="width:0%"></i></div>
      ${usage[n] ? `<div class="row"><span>استهلاك ${esc(R.l)}</span><span dir="ltr">↓ ${esc(fmtBytes(usage[n].tx))} · ↑ ${esc(fmtBytes(usage[n].rx))}</span></div>` : ''}</article>`).join('')
    : '<div class="empty" style="grid-column:1/-1">لا توجد بيانات للإنترفيسات بعد.</div>';
  updateLive();
}

$('chartMetric').addEventListener('input', render);
$('rangeBtn').onclick = async () => { ri = (ri + 1) % RANGES.length; $('rangeBtn').textContent = RANGES[ri].t; await AutoRefresh.now(); };
start();
