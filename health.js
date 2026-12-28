'use strict';
const TOP_BTN = 'rangeBtn';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
let canEdit = true;
const STALE_MIN = 6; // القراءة تصل كل دقيقة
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
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.health ?? 'view');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'owner' || lvl === 'edit';
  await AutoRefresh.start({ db, show, load, source: () => ({ label: 'آخر قراءة للـ CCR', ts: cur?.taken_at }), onFirst: render });
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

const RANGES = [{ h: 24, t: 'آخر 24 ساعة' }, { h: 168, t: 'آخر 7 أيام' }, { h: 6, t: 'آخر 6 ساعات' }];
const HCOLS = 'taken_at,cpu,cpu_temp,mem_pct,rx_bps,tx_bps,loss,rtt,bcast';
let ri = 0, series = [], loadedRange = -1, cur = null, onIface = null;
const fmtRate = (b) => (b == null ? '—' : !b ? '0' : b >= 1e9 ? (b / 1e9).toFixed(2) + ' Gbps' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' Mbps' : (b / 1e3).toFixed(0) + ' Kbps');
const METRICS = {
  rx_bps: ['سرعة التحميل', fmtRate], tx_bps: ['سرعة الرفع', fmtRate], loss: ['الفقد في خط الإنترنت', (v) => Math.round(v) + '%', 100],
  rtt: ['زمن الاستجابة', (v) => Math.round(v) + ' ms', 20], bcast: ['رسائل البث في الثانية، أعلى منفذ', (v) => String(Math.round(v)), 100], cpu: ['استهلاك معالج الـ CCR', (v) => Math.round(v) + '%', 100], cpu_temp: ['حرارة معالج الـ CCR', (v) => Math.round(v) + '°', 100]
};
const upText = (s) => { // 1w2d3h4m5s
  const g = (u) => Number((String(s || '').match(new RegExp('(\\d+)' + u)) || [])[1] || 0);
  const d = g('w') * 7 + g('d'), h = g('h'), m = g('m');
  return !s ? '—' : d ? `${d} يوم و${h} س` : h ? `${h} س و${m} د` : `${m} د`;
};

async function fetchSince(iso) {
  let all = [];
  for (let from = 0; from < 10000; from += 1000) {
    const { data, error } = await db.from('net_health').select(HCOLS).gt('taken_at', iso).order('taken_at', { ascending: true }).range(from, from + 999);
    if (error) throw error;
    all = all.concat(data);
    if (data.length < 1000) break;
  }
  return all;
}

async function load() {
  const r = ri, cutoff = Date.now() - RANGES[r].h * 3600e3, more = loadedRange === r && series.length;
  try {
    const [st, rows, rt] = await Promise.all([
      db.from('net_state').select('taken_at,data,st').eq('id', 1).maybeSingle(),
      fetchSince(more ? series[series.length - 1].taken_at : new Date(cutoff).toISOString()), // الجديد فقط بعد أول تحميل
      db.from('routers').select('iface,online,last_seen').limit(2000)
    ]);
    if (st.error) throw st.error;
    cur = st.data;
    series = (more ? series.concat(rows) : rows).filter((p) => new Date(p.taken_at).getTime() >= cutoff);
    loadedRange = r;
    onIface = rt.error ? null : rt.data.reduce((m, x) => { if (x.iface && x.iface !== '-') { const o = (m[x.iface] ??= { n: 0, on: 0 }); o.n++; if (x.online && !(Date.now() - new Date(x.last_seen) > 12 * 60000)) o.on++; } return m; }, {});
  } catch (e) { throw new Error('تعذر التحميل: ' + (e.message || e)); }
  render();
}

let chartHit = null;
function drawChart() {
  const key = $('chartMetric').value, [name, fmt, floor] = METRICS[key];
  $('chartT').textContent = `${name}، ${RANGES[ri].t}`;
  const pts = series.filter((p) => p[key] != null);
  chartHit = null;
  if (pts.length < 2) { $('chart').innerHTML = '<div class="note" style="padding:60px 12px;text-align:center">يظهر المنحنى بعد دقائق من بدء القراءة.</div>'; return; }
  const W = Math.max(280, $('chart').clientWidth || 600), H = 220, P = 76;
  const time = (p) => new Date(p.taken_at).getTime(), t0 = time(pts[0]), t1 = time(pts[pts.length - 1]);
  const max = Math.max(floor || 1, ...pts.map((p) => p[key]));
  const x = (p) => P + ((time(p) - t0) / Math.max(1, t1 - t0)) * (W - P - 10), y = (v) => H - 22 - (v / max) * (H - 40), base = y(0);
  // انقطاع في القراءات أطول من 12 دقيقة يظهر فراغاً، لا خطاً متصلاً
  const segs = [[]];
  pts.forEach((p, i) => { if (i && time(p) - time(pts[i - 1]) > 12 * 60000) segs.push([]); segs[segs.length - 1].push(p); });
  const long = t1 - t0 > 26 * 3600e3;
  const tm = (t) => new Date(t).toLocaleString('ar-EG-u-nu-latn', { ...(long ? { month: 'numeric', day: 'numeric' } : {}), hour: '2-digit', minute: '2-digit' });
  chartHit = { pts, x, y, key, fmt, W };
  $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(name)}">
    ${[0, .5, 1].map((k) => `<line class="gl" x1="${P}" y1="${y(max * k)}" x2="${W}" y2="${y(max * k)}"/><text x="${P - 8}" y="${y(max * k) + 4}" text-anchor="end">${esc(fmt(max * k))}</text>`).join('')}
    ${segs.map((s) => { const l = s.map((p) => `${x(p).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' '); return `<polygon class="ar" points="${x(s[0]).toFixed(1)},${base} ${l} ${x(s[s.length - 1]).toFixed(1)},${base}"/><polyline class="ln" points="${l}"/>`; }).join('')}
    <text x="${P}" y="${H - 4}">${esc(tm(t0))}</text><text x="${W - 4}" y="${H - 4}" text-anchor="end">${esc(tm(t1))}</text>
    <g id="cur" visibility="hidden"><line class="cur" y1="${y(max)}" y2="${base}"/><circle class="pt" r="4.5"/></g></svg>`;
}
function chartPoint(e) {
  const svg = $('chart').querySelector('svg');
  if (!svg || !chartHit) return;
  const g = svg.querySelector('#cur'), { pts, x, y, key, fmt, W } = chartHit;
  if (e.type === 'pointerleave') { g.setAttribute('visibility', 'hidden'); $('chartV').textContent = ''; return; }
  const b = svg.getBoundingClientRect(), mx = ((e.clientX - b.left) / b.width) * W;
  const p = pts.reduce((m, q) => (Math.abs(x(q) - mx) < Math.abs(x(m) - mx) ? q : m));
  g.setAttribute('visibility', 'visible');
  g.children[0].setAttribute('x1', x(p)); g.children[0].setAttribute('x2', x(p));
  g.children[1].setAttribute('cx', x(p)); g.children[1].setAttribute('cy', y(p[key]));
  $('chartV').textContent = `${fmt(p[key])}، ${new Date(p.taken_at).toLocaleString('ar-EG-u-nu-latn', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
}
['pointermove', 'pointerdown', 'pointerleave'].forEach((t) => $('chart').addEventListener(t, chartPoint));
let rsz; window.addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(() => { if (loadedRange >= 0) drawChart(); }, 200); });

const tile = (label, value, cls = '', txt = true) => `<div class="stat"><b class="${txt ? 'txt ' : ''}${cls}"><bdi>${value}</bdi></b><span>${label}</span></div>`;
function portCard(p, d, st, old) {
  const q = st.ports?.[p.name] || {}, wan = p.name === (d.wan?.parent || d.wan?.iface), chk = st.chk || {};
  const flaps = (q.flaps || []).filter((t) => Date.now() - t < 864e5).length, r = onIface?.[p.name];
  const err = (p.fcs || 0) + (p.align || 0);
  const loop = chk['loop:' + p.name]?.on || Object.entries(chk).some(([k, v]) => k.startsWith('loopx:') && v.on && k.slice(6).split('|').includes(p.name));
  const bc = p.rx_bcast_ps == null || wan ? null : Math.round(p.rx_bcast_ps + (p.rx_mcast_ps || 0));
  const [cls, label] = old ? ['', 'غير مؤكد'] : loop ? ['fault', 'اشتباه لوب'] : p.disabled ? ['', 'معطّل'] : p.up ? ['ok', 'يعمل'] : q.known ? ['fault', 'مقطوع'] : ['', 'غير مستخدم'];
  const row = (k, v, c = '') => `<div class="row"><span>${k}</span><span class="${c}"><bdi>${v}</bdi></span></div>`;
  return `<article class="card port${p.up ? '' : ' off'}"><div class="row"><h3 class="ip">${esc(p.name)}</h3><span class="badge ${cls}">${label}</span></div>
    ${wan ? '<div class="note">خط الإنترنت يدخل من هنا</div>' : ''}
    ${p.up ? row('السرعة', esc(p.rate || '—') + (p.full === false ? ' نصف اتجاه' : ''), chk['rate:' + p.name]?.on || p.full === false ? 'off-txt' : '') : ''}
    ${r ? row('الراوترات عليه', `${r.on} من ${r.n} متصل`) : ''}
    ${p.up || q.known ? row('مرات الفصل (24 ساعة)', flaps || 'لا يوجد', flaps ? 'off-txt' : '') : ''}
    ${p.up && (p.fcs != null || p.align != null) ? row('أخطاء الكابل', err ? err.toLocaleString('en') : 'لا يوجد', chk['err:' + p.name]?.on ? 'off-txt' : '') : ''}
    ${p.up && bc != null ? row('رسائل البث', `${bc} في الثانية`, loop ? 'off-txt' : '') : ''}
    ${p.sfp_rx_dbm != null ? row('إشارة الألياف المستقبَلة', p.sfp_rx_dbm.toFixed(1) + ' dBm') : ''}</article>`;
}

function render() {
  $('rangeBtn').textContent = RANGES[ri].t;
  const d = cur?.data || {}, st = cur?.st || {}, old = !cur || stale(cur.taken_at);
  $('stale').classList.toggle('hidden', !old);
  $('stale').textContent = !cur ? 'لم تصل أي قراءة بعد. تبدأ القراءة من برنامج المراقبة على جهازك.' : `توقفت القراءة، آخرها ${ago(cur.taken_at)}. الأرقام أدناه قديمة. تأكد من برنامج المراقبة واتصال جهازك بالـ CCR.`;
  const iss = cur && !old ? netIssues(cur) : [];
  $('verdict').innerHTML = !cur || old ? '' : iss.length ? `<div class="grp ${iss.some((x) => x.sev === 'crit') ? 'crit' : 'warn'}"><h3>يحتاج انتباهك</h3><ul>${iss.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul></div>` : '<div class="good">خط الإنترنت والـ CCR والمنافذ سليمة</div>';

  const T = ['1.1.1.1', '8.8.8.8'].map((k) => d.ping?.[k]).filter(Boolean), gw = d.ping?.gateway;
  const loss = T.length ? Math.min(...T.map((x) => x.loss)) : null, rs = T.map((x) => x.avg).filter((x) => x != null), rtt = rs.length ? Math.min(...rs) : null;
  const c = (v) => (old ? 'nil' : v), peak = Math.max(0, ...series.map((p) => p.rx_bps || 0));
  $('wanName').textContent = d.wan?.iface ? `(${d.wan.iface}${d.wan.parent ? ' على ' + d.wan.parent : ''})` : '';
  $('lineStats').innerHTML = tile('التحميل الآن', fmtRate(d.wan?.rx_bps), c('')) + tile('الرفع الآن', fmtRate(d.wan?.tx_bps), c(''))
    + tile('أعلى تحميل، ' + RANGES[ri].t, peak ? fmtRate(peak) : '—')
    + tile('الفقد', loss == null ? '—' : loss + '%', c(loss == null ? '' : loss >= 20 ? 'bad' : 'ok'))
    + tile('زمن الاستجابة', rtt == null ? '—' : rtt + ' ms', c(rtt == null ? '' : rtt >= 100 ? 'warn' : 'ok'))
    + tile('الوصلة إلى المزوّد', !gw ? '—' : gw.loss >= 100 ? 'لا رد' : gw.loss ? `فقد ${gw.loss}%` : 'سليمة', c(!gw ? '' : gw.loss >= 20 ? 'bad' : 'ok'));
  const mem = d.mem_total_mb && d.mem_free_mb != null ? Math.round((1 - d.mem_free_mb / d.mem_total_mb) * 100) : null;
  $('ccrName').innerHTML = d.model ? `(<bdi>${esc(d.model)}</bdi>، إصدار ${esc(d.version || '—')})` : '';
  $('ccrStats').innerHTML = tile('المعالج', d.cpu == null ? '—' : d.cpu + '%', c(d.cpu >= 90 ? 'bad' : d.cpu >= 75 ? 'warn' : 'ok')) + tile('حرارة المعالج', d.cpu_temp == null ? '—' : d.cpu_temp + '°', c(d.cpu_temp >= 80 ? 'bad' : d.cpu_temp >= 70 ? 'warn' : 'ok'))
    + tile('الذاكرة المستخدمة', mem == null ? '—' : mem + '%', c(mem >= 90 ? 'warn' : '')) + tile('يعمل منذ', esc(upText(d.uptime)), c(''))
    + Object.entries(d.psu || {}).map(([k, v]) => tile('مزوّد الطاقة ' + esc(k.slice(3)), v === 'ok' ? 'سليم' : 'لا يعمل', c(v === 'ok' ? 'ok' : 'warn'))).join('');
  const ports = d.ports || [];
  $('portSum').textContent = ports.length && !old ? `(${ports.filter((p) => p.up).length} تعمل من ${ports.length})` : '';
  // فحص اللوب: سيل رسائل بث على منفذ، أو أجهزة تظهر على منفذين، أو رسالة من المايكروتك نفسه
  const lp = Object.entries(st.chk || {}).filter(([k, v]) => /^loop/.test(k) && v.on), read = ports.some((p) => p.rx_bcast_ps != null);
  $('loop').innerHTML = old || !ports.length ? '' : lp.length ? `<div class="grp crit"><h3>اشتباه لوب في الشبكة</h3><ul>${iss.filter((x) => /لوب/.test(x.text)).map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul>
      <p class="note" style="margin:6px 0 0">افصل الكابلات الخارجة من السويتش على هذا المنفذ واحداً واحداً. الكابل الذي تهدأ بعده رسائل البث هو سبب اللوب، أو خلفه جهاز معطّل يغرق الشبكة.</p></div>`
    : read ? '<div class="good">لا علامات لوب على أي منفذ</div>' : '<div class="note" style="margin-bottom:12px">فحص اللوب يبدأ مع القراءة القادمة.</div>';
  $('list').innerHTML = [...ports].sort((a, b) => b.up - a.up || a.name.localeCompare(b.name, 'en', { numeric: true })).map((p) => portCard(p, d, st, old)).join('') || '<div class="empty" style="grid-column:1/-1">لا توجد بيانات للمنافذ بعد.</div>';
  drawChart();
}
$('chartMetric').addEventListener('input', drawChart);
$('rangeBtn').onclick = async () => { ri = (ri + 1) % RANGES.length; $('rangeBtn').textContent = RANGES[ri].t; await AutoRefresh.now(); };
start();
