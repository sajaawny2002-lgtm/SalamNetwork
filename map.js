'use strict';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let rows = [], scanState = null, canEdit = false;
let sel = null;   // الجهاز المفتوحة تفاصيله
let wire = null;  // وضع الربط: { id, dir } — dir: 'chain' نرتب الخط جهازاً بعد جهاز، 'out' فروع من id، 'ins' جهاز بين id وما بعده، 'in' مصدر سلك id
let busy = false;
const closed = new Set(); // فروع مطوية
const ROOT = 'ccr', W = 116, H = 88;
let per = 8, wide = 3000; // عرض الصفوف: يختارهما fit() حسب شكل الشاشة
let mode = (() => { try { return localStorage.getItem('mapMode') === 'ring' ? 'ring' : 'line'; } catch (_) { return 'line'; } })();
const count = (n) => (n === 1 ? 'جهاز واحد' : n === 2 ? 'جهازان' : n + (n <= 10 ? ' أجهزة' : ' جهازاً'));

function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 3200); }
function show(which, text) {
  $('msg').classList.toggle('hidden', which !== 'msg');
  $('login').classList.toggle('hidden', which !== 'login');
  $('main').classList.toggle('hidden', which !== 'main');
  if (text) $('msg').textContent = text;
}
const STATE = { on: 'متصل', off: 'منقطع', wait: 'لم يرد في آخر فحص', unk: 'غير مؤكد' };
const MARK = { on: '✓', off: '×', wait: '!', unk: '؟' };
const stateOf = (r) => { const o = window.routerState(r, scanState); return o === true ? 'on' : o === false ? 'off' : o === 'wait' ? 'wait' : 'unk'; };
const nameOf = (r) => (r.auto_added ? r.ip || 'جهاز جديد' : r.location || r.model);
const byId = (id) => rows.find((r) => r.id === id);

async function start() {
  if (!db) return show('msg', 'تعذر تحميل مكتبة Supabase، تحقق من الاتصال بالإنترنت.');
  const session = await window.ensureSession(db);
  if (!session) return show('login');
  const { data: role, error } = await db.from('user_roles').select('role, perms').eq('user_id', session.user.id).maybeSingle();
  if (error) { AutoRefresh.retry(start); return show('msg', 'تعذر التحقق من الصلاحية: ' + error.message + ' (ستُعاد المحاولة تلقائياً)'); }
  const lvl = role?.role === 'owner' ? 'edit' : role?.role === 'employee' ? (role.perms?.routers ?? 'edit') : 'none';
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'edit';
  await AutoRefresh.start({ db, show, load, source: () => ({ label: 'آخر فحص للأجهزة', ts: scanState?.last_scan_at }), onFirst: () => fit() });
}

async function load() {
  const [r, st] = await Promise.all([db.from('routers').select('id,model,location,ip,iface,status,fault_type,online,last_seen,down_alerted,auto_added,parent_id'), db.from('monitor_state').select('*').eq('id', 1).maybeSingle()]);
  if (r.error || st.error) throw new Error('تعذر التحميل: ' + (r.error || st.error).message);
  rows = r.data; scanState = st.data;
  render();
}

// ===== الشجرة: الـ CCR ← المنفذ ← الأجهزة. من لم يُربط بجهاز يبقى على منفذه =====
const portOf = (r) => (r.iface && r.iface !== '-' ? r.iface : '');
function buildTree() {
  const ids = new Map(rows.map((r) => [r.id, r]));
  const kids = new Map(), add = (p, k) => (kids.get(p) || kids.set(p, []).get(p)).push(k);
  // حلقة في الربط (أ من ب وب من أ) لا يصل إليها الـ CCR: نعيد الجهاز إلى منفذه
  const loops = (r) => { const seen = new Set([r.id]); let p = ids.get(r.parent_id); while (p) { if (seen.has(p.id)) return true; seen.add(p.id); p = ids.get(p.parent_id); } return false; };
  const parent = new Map();
  for (const r of rows) {
    const p = ids.has(r.parent_id) && !loops(r) ? r.parent_id : 'port:' + portOf(r);
    parent.set(r.id, p); add(p, r.id);
  }
  const ports = [...kids.keys()].filter((k) => k.startsWith('port:')).sort((a, b) => (a === 'port:') - (b === 'port:') || a.localeCompare(b, 'en', { numeric: true }));
  ports.forEach((p) => parent.set(p, ROOT));
  kids.set(ROOT, ports);
  return { ids, kids, parent };
}
const below = (t, id, out = []) => { for (const k of t.kids.get(id) || []) { out.push(k); below(t, k, out); } return out; };
// أصل المشكلة: أعلى جهاز منقطع في السلسلة فوق هذا الجهاز
function cause(t, id) { let top = null, p = t.parent.get(id); while (p && t.ids.has(p)) { if (stateOf(t.ids.get(p)) !== 'off') break; top = p; p = t.parent.get(p); } return top; }

const size = (id) => (id === ROOT ? [150, 76] : id.startsWith('port:') ? [W, 58] : [W, H]);
// الخط: أطول سلسلة من الجهاز حتى آخر جهاز بعده، وما عداها فروع تخرج منه
function lineOf(t, id, vis) {
  const kids = (x) => (closed.has(x) ? [] : (t.kids.get(x) || []).filter((k) => vis.has(k)));
  const len = (x) => 1 + Math.max(0, ...kids(x).map(len));
  const build = (x) => { const ids = [], subs = []; for (let c = x; c;) { const ks = kids(c), next = ks.reduce((a, b) => (!a || len(b) > len(a) ? b : a), null); ks.forEach((o) => { if (o !== next) subs.push({ at: ids.length, line: build(o) }); }); ids.push(c); c = next; } return { ids, subs }; };
  return build(id);
}
// لكل منفذ: خطوطه المرتبة، والأجهزة التي لم تُرتّب على خط بعد (لا نرسم لها سلكاً لأن ترتيبها غير معروف)
function portLines(t, vis) {
  return t.kids.get(ROOT).filter((p) => vis.has(p)).map((p) => {
    const ks = closed.has(p) ? [] : t.kids.get(p).filter((k) => vis.has(k)), linked = (k) => (t.kids.get(k) || []).length > 0 || k === wire?.first;
    return { p, lines: ks.filter(linked).map((k) => lineOf(t, k, vis)).sort((a, b) => b.ids.length - a.ids.length), loose: ks.filter((k) => !linked(k)) };
  });
}
const looseText = (p, n) => `${count(n)} على \u2068${p.slice(5) || 'منفذ غير معروف'}\u2069 لم تُرتّب على خط بعد`;
const col = (id) => (tree.ids.has(id) ? stateOf(tree.ids.get(id)) : 'bus');

// خطي: البداية يميناً عند الـ CCR، والنهاية يساراً. الفرع ينزل تحت الجهاز الذي يخرج منه
function lineLayout(t, vis) {
  const g = { nodes: [], wires: [], labels: [] }, CW = W + 40, RH = H + 34, X = (c) => -c * CW;
  let y = 0;
  const put = (l, c, r) => { // يعيد الصف الفارغ التالي
    l.ids.forEach((id, i) => { g.nodes.push({ id, x: X(c + i), y: r, first: c === 2 && !i && l.ids.length > 1, last: i === l.ids.length - 1 && l.ids.length > 1 }); if (i) g.wires.push([id, `M${X(c + i - 1)} ${r}H${X(c + i)}`]); });
    let next = r + RH;
    for (const s of [...l.subs].reverse()) { g.wires.push([s.line.ids[0], corner(X(c + s.at), r, next, X(c + s.at + 1))]); next = put(s.line, c + s.at + 1, next); }
    return next;
  };
  g.nodes.push({ id: ROOT, x: 0, y: 0 });
  for (const { p, lines, loose } of portLines(t, vis)) {
    const y0 = y;
    g.nodes.push({ id: p, x: X(1), y: y0 });
    g.wires.push([p, y0 ? corner(0, 0, y0, X(1)) : `M0 0H${X(1)}`]);
    lines.forEach((l, i) => { g.wires.push([l.ids[0], i ? corner(X(1), y0, y, X(2)) : `M${X(1)} ${y0}H${X(2)}`]); y = put(l, 2, y); });
    y = tray(g, p, loose, X(2) + W / 2, y + (lines.length ? 4 : 0), per);
    if (y === y0) y += RH;
    y += 14;
  }
  return g;
}
function tray(g, p, ids, right, y, n) {
  if (!ids.length) return y;
  g.labels.push({ x: right, y: y - H / 2, text: looseText(p, ids.length) });
  ids.forEach((id, i) => g.nodes.push({ id, x: right - W / 2 - (i % n) * (W + 12), y: y + 44 + Math.floor(i / n) * (H + 14) }));
  return y + 44 + Math.ceil(ids.length / n) * (H + 14) + 12;
}
function corner(x, y0, y1, x1) { return `M${x} ${y0}V${y1 - 12}Q${x} ${y1} ${x + Math.sign(x1 - x) * 12} ${y1}H${x1}`; }

// حلقي: كل خط حلقة تبدأ من منفذ الـ CCR في الأعلى وتدور حتى آخر جهاز. الفروع تخرج إلى خارج الحلقة
function ringLayout(t, vis) {
  const boxes = [], STEP = 152;
  for (const { p, lines, loose } of portLines(t, vis)) {
    for (const l of lines) {
      const g = { nodes: [], wires: [], labels: [] }, slots = [[]]; let n = 1; // الخانة 0 للمنفذ
      const spokes = [];
      const spread = (line, depth, from) => { const a = n++; line.ids.forEach((id, i) => spokes.push({ id, a, d: depth + i, from: i ? { id: line.ids[i - 1] } : from })); line.subs.forEach((s) => spread(s.line, depth + s.at + 1, { id: line.ids[s.at] })); };
      const ring = l.ids.map((id, i) => { const a = n++; l.subs.filter((s) => s.at === i).forEach((s, j) => { if (!j) n--; spread(s.line, 1, { id }); }); return { id, a }; });
      const R = Math.max(150, n * STEP / (2 * Math.PI)), at = (a, r) => { const q = (a / n) * 2 * Math.PI - Math.PI / 2; return [r * Math.cos(q), r * Math.sin(q)]; };
      g.nodes.push({ id: p, x: 0, y: -R, ccr: true });
      const where = new Map(); let pa = 0;
      ring.forEach((o, i) => { const [x, y] = at(o.a, R), [x0, y0] = at(pa, R); where.set(o.id, [x, y]); g.nodes.push({ id: o.id, x, y, first: !i, last: i === ring.length - 1 }); g.wires.push([o.id, `M${x0} ${y0}A${R} ${R} 0 ${(o.a - pa) / n > 0.5 ? 1 : 0} 1 ${x} ${y}`]); pa = o.a; });
      for (const s of spokes) { const [x, y] = at(s.a, R + s.d * STEP), [x0, y0] = where.get(s.from.id); where.set(s.id, [x, y]); g.nodes.push({ id: s.id, x, y, last: !(t.kids.get(s.id) || []).some((k) => vis.has(k)) }); g.wires.push([s.id, `M${x0} ${y0}L${x} ${y}`]); }
      g.labels.push({ x: 0, y: -8, mid: true, text: `خط \u2068${p.slice(5) || 'غير معروف'}\u2069: ${count(ring.length + spokes.length)}` });
      boxes.push(g);
    }
    if (loose.length || !lines.length) { const g = { nodes: [{ id: p, x: 0, y: 0, ccr: true }], wires: [], labels: [] }; tray(g, p, loose, W / 2, 90, per); boxes.push(g); }
  }
  // نصفّ الحلقات من اليمين إلى اليسار على صفوف
  const out = { nodes: [], wires: [], labels: [] }; let x = 0, y = 0, rowH = 0;
  for (const g of boxes) {
    const b = bounds(g); if (x && x + b.w > wide) { x = 0; y += rowH + 50; rowH = 0; }
    const dx = -x - b.x1, dy = y - b.y0;
    g.nodes.forEach((n) => out.nodes.push({ ...n, x: n.x + dx, y: n.y + dy })); g.labels.forEach((l) => out.labels.push({ ...l, x: l.x + dx, y: l.y + dy })); g.wires.forEach((w) => out.wires.push([...w, dx, dy]));
    x += b.w + 60; rowH = Math.max(rowH, b.h);
  }
  return out;
}
function bounds(g) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of g.nodes) { const [w, h] = size(n.id); x0 = Math.min(x0, n.x - w / 2 - 10); x1 = Math.max(x1, n.x + w / 2 + 10); y0 = Math.min(y0, n.y - h / 2 - 12); y1 = Math.max(y1, n.y + h / 2 + 16); }
  for (const l of g.labels) if (!l.mid) { x1 = Math.max(x1, l.x); x0 = Math.min(x0, l.x - 330); y0 = Math.min(y0, l.y - 10); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}
const arrange = (t, vis) => (mode === 'ring' ? ringLayout : lineLayout)(t, vis);

const ICON = '<svg viewBox="0 0 34 28" aria-hidden="true"><rect x="6" y="17" width="22" height="8" rx="2.5"/><path d="M11 21h.01M15.5 21h.01M17 17v-4M12.7 9.3a6 6 0 0 1 8.6 0M9.2 5.8a11 11 0 0 1 15.6 0"/></svg>';
const visible = (t) => { // «المسمّاة فقط» تخفي غير المسمّاة إلا إن كان يخرج منها سلك، و«الجزء المعروض» يعرض منفذاً واحداً
  const part = $('fPart').value, only = $('named').checked, vis = new Set();
  for (const p of t.kids.get(ROOT)) {
    if (part && p !== part) continue;
    vis.add(p);
    for (const k of below(t, p)) if (!only || !t.ids.get(k).auto_added || (t.kids.get(k) || []).length) vis.add(k);
  }
  return vis;
};
const matches = (r) => {
  const q = $('q').value.trim().toLowerCase(), f = $('fStatus').value;
  return (!f || stateOf(r) === f) && (!q || [r.location, r.model, r.ip].some((v) => String(v || '').toLowerCase().includes(q)));
};
let tree = null, pos = new Map(), full = { w: 1, h: 1 };

function render() {
  const n = (s) => rows.filter((r) => stateOf(r) === s).length;
  $('nAll').textContent = rows.length; $('nOn').textContent = n('on'); $('nOff').textContent = n('off'); $('nWait').textContent = n('wait');
  const stale = window.scanStale(scanState);
  $('stale').classList.toggle('hidden', !stale);
  if (stale) $('stale').textContent = `الحالات غير مؤكدة الآن: ${scanState?.last_scan_at ? 'آخر فحص ' + ago(scanState.last_scan_at) : 'لم يصل أي فحص بعد'}. تأكد أن برنامج المراقبة يعمل على جهازك.`;

  const t = tree = buildTree(), part = $('fPart').value, ports = t.kids.get(ROOT);
  $('fPart').innerHTML = '<option value="">كل الشبكة</option>' + ports.map((p) => `<option value="${esc(p)}">${esc(p.slice(5) || 'بلا منفذ معروف')} (${below(t, p).length})</option>`).join('');
  $('fPart').value = ports.includes(part) ? part : '';
  const vis = visible(t), g = arrange(t, vis), bb = bounds(g), html = [];
  pos = new Map(); full = { w: bb.w, h: bb.h };
  const tail = wire && byId(wire.id) ? wire.id : null; // لا يُربط الجهاز بنفسه ولا بما يصنع حلقة
  const no = (r) => !wire ? false : !tail ? portOf(r) !== wire.id.slice(5) : r.id === tail || (wire.dir === 'in' ? below(t, tail) : above(t, tail)).includes(r.id);
  for (const nd of g.nodes) {
    const [w, h] = size(nd.id), x = nd.x - w / 2 - bb.x0, y = nd.y - h / 2 - bb.y0, r = t.ids.get(nd.id), at = `style="left:${x}px;top:${y}px"`;
    if (!pos.has(nd.id)) pos.set(nd.id, { x, y, w, h });
    const total = below(t, nd.id).length, fold = closed.has(nd.id) && total ? `<span class="more">+${total}</span>` : '';
    if (nd.id === ROOT) html.push(`<button type="button" class="nd ccr" data-id="${ROOT}" ${at} aria-label="الـ CCR">${ICON}CCR</button>`);
    else if (!r) html.push(`<button type="button" class="nd port ${sel === nd.id ? 'sel' : ''}" data-id="${esc(nd.id)}" ${at}><b>${esc(nd.id.slice(5) || '؟')}</b><small>${nd.ccr ? 'من الـ CCR' : nd.id === 'port:' ? 'بلا منفذ معروف' : count(total)}</small>${fold}</button>`);
    else {
      const s = stateOf(r), down = s === 'off' && !cause(t, r.id) && below(t, r.id).some((k) => stateOf(t.ids.get(k)) === 'off');
      const cls = [s, down ? 'root' : '', wire ? (r.id === tail ? 'sel' : no(r) ? 'no' : '') : sel === r.id ? 'sel' : '', !wire && !matches(r) ? 'dim' : ''].filter(Boolean).join(' ');
      const tag = fold || (nd.first ? '<span class="more tag">البداية</span>' : nd.last ? '<span class="more tag">النهاية</span>' : '');
      html.push(`<button type="button" class="nd ${cls}" data-id="${esc(r.id)}" ${at} aria-label="${esc(nameOf(r))}، ${STATE[s]}"><span class="mk">${MARK[s]}</span>${ICON}<span class="nm">${r.auto_added ? `<bdi dir="ltr">${esc(nameOf(r)).replace(/^(\d+\.\d+\.)/, '<u>$1</u>')}</bdi>` : esc(nameOf(r))}</span>${r.auto_added ? '' : `<small>${esc(r.ip)}</small>`}${tag}</button>`);
    }
  }
  for (const l of g.labels) html.push(`<span class="lbl2${l.mid ? ' mid' : ''}" style="left:${l.x - bb.x0}px;top:${l.y - bb.y0}px">${esc(l.text)}</span>`);
  $('wires').setAttribute('width', full.w); $('wires').setAttribute('height', full.h);
  $('wires').innerHTML = `<g transform="translate(${-bb.x0} ${-bb.y0})">${g.wires.map(([id, d, dx, dy]) => `<path class="${col(id)}${id === (wire?.id || sel) ? ' hot' : ''}" d="${d}"${dx === undefined ? '' : ` transform="translate(${dx} ${dy})"`}/>`).join('')}</g>`;
  const focus = document.activeElement?.closest?.('.nd')?.dataset.id;
  $('nodes').innerHTML = html.join('');
  if (focus) $('nodes').querySelector(`[data-id="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  card();
}
const above = (t, id) => { const out = []; let p = t.parent.get(id); while (p && t.ids.has(p)) { out.push(p); p = t.parent.get(p); } return out; };

// ===== تفاصيل الجهاز =====
function card() {
  const el = $('card'), r = sel && byId(sel), port = !r && sel && tree.kids.has(sel) ? sel : null;
  el.classList.toggle('hidden', !(r || port) || !!wire);
  if (!(r || port) || wire) return;
  const paint = (h) => { if (el.dataset.html !== h) { el.dataset.html = h; el.innerHTML = h; } };
  if (port) return paint(`<button type="button" class="x" data-x aria-label="إغلاق">×</button><h3 class="ph">المنفذ <span class="ip">${esc(port.slice(5) || 'غير معروف')}</span></h3>
    <div class="row"><span>عليه</span><span>${count(below(tree, port).length)}</span></div>
    <div class="acts">${canEdit ? '<button type="button" class="btn sm" data-wire="chain">رتّب خطاً من بدايته</button>' : ''}<button type="button" class="btn sm sec" data-fold>${closed.has(port) ? 'أظهر أجهزته' : 'أخفِ أجهزته'}</button></div>`);
  const s = stateOf(r), p = tree.parent.get(r.id), src = tree.ids.get(p), out = (tree.kids.get(r.id) || []).length, why = s === 'off' && cause(tree, r.id);
  const hit = s === 'off' && !why ? below(tree, r.id).filter((k) => stateOf(tree.ids.get(k)) === 'off').length : 0;
  const ip = r.ip && /^[\w.\-:]+$/.test(r.ip) ? `<a class="ip" href="http://${esc(r.ip)}" target="_blank" rel="noopener">${esc(r.ip)}</a>` : esc(r.ip || '—');
  const html = `<button type="button" class="x" data-x aria-label="إغلاق">×</button><span class="st ${s === 'unk' ? '' : s}">${STATE[s]}</span><h3>${esc(nameOf(r))}</h3>
    <div class="row"><span>العنوان</span>${ip}</div>
    <div class="row"><span>آخر ظهور</span><span>${r.last_seen ? esc(ago(r.last_seen)) : 'غير معروف'}</span></div>
    <div class="row"><span>السلك قادم من</span><span>${src ? esc(nameOf(src)) : esc('المنفذ ' + (p.slice(5) || 'غير معروف'))}</span></div>
    <div class="row"><span>يخرج منه</span><span>${out ? count(out) : 'لا شيء'}</span></div>
    ${r.status === 'fault' ? `<div class="row"><span>العطل</span><span class="off-txt">${esc(r.fault_type || 'فيه عطل')}</span></div>` : ''}
    ${why ? `<p class="why">الأرجح أن السبب انقطاع «${esc(nameOf(byId(why)))}» قبله.</p>` : hit ? `<p class="why">ابدأ من هنا: انقطع بعده ${count(hit)}.</p>` : ''}
    <div class="acts">${canEdit ? `<button type="button" class="btn sm" data-wire="${out ? 'ins' : 'chain'}">${out ? 'أدخل جهازاً بعده مباشرة' : 'أكمل الخط بعده'}</button>${out ? '<button type="button" class="btn sm sec" data-wire="out">أضف فرعاً يخرج منه</button>' : ''}<button type="button" class="btn sm sec" data-wire="in">غيّر مصدر السلك</button>${src ? '<button type="button" class="btn sm sec" data-cut>افصله عن الخط</button>' : ''}` : ''}
    ${out ? `<button type="button" class="btn sm sec" data-fold>${closed.has(r.id) ? 'أظهر ما بعده' : 'أخفِ ما بعده'}</button>` : ''}<a class="btn sm sec" href="routers.html?ip=${encodeURIComponent(r.ip || '')}">افتح في صفحة الراوترات</a></div>`;
  paint(html);
}

// ===== ربط الأسلاك =====
function beginWire(id, dir) {
  wire = { id, dir, n: 0, log: [] }; sel = null;
  $('wireBar').classList.remove('hidden'); wireText(); render(); if (pos.has(id)) center(id, Math.max(k, 0.5));
}
function wireText() {
  const r = byId(wire.id), name = r ? `«${nameOf(r)}»` : '';
  $('wireText').textContent = wire.dir === 'in' ? `اضغط على الجهاز الذي يأتي منه سلك ${name}.`
    : wire.dir === 'ins' ? `اضغط على الجهاز الذي يأتي مباشرة بعد ${name} وقبل ما يليه.`
    : wire.dir === 'out' ? `اضغط على أول جهاز في كل فرع يخرج من ${name}.`
    : r ? `آخر جهاز في الخط: ${name}. اضغط على الجهاز الذي بعده، وعند نهاية الخط اضغط «تم».`
    : `اضغط على أول جهاز يصله السلك من ${wire.id.slice(5) || 'المنفذ'}، ثم الذي بعده، حتى نهاية الخط.`;
  $('wireUndo').classList.toggle('hidden', !wire.log.length);
  $('wireEnd').textContent = wire.n ? 'تم' : 'إلغاء';
}
function endWire() { wire = null; $('wireBar').classList.add('hidden'); render(); }
$('wireEnd').onclick = endWire;
$('wireUndo').onclick = async () => {
  const w = wire, last = w?.log[w.log.length - 1]; if (!last) return;
  if (last.child && !(await link(last.child, last.old))) return;
  if (wire !== w) return;
  w.log.pop(); w.n--; w.id = last.tail; if (w.first && !byId(w.id)) w.first = null;
  wireText(); render(); if (pos.has(w.id)) center(w.id, k);
};
async function link(child, parent) {
  if (busy) return false;
  busy = true;
  try {
    const { data, error } = await db.from('routers').update({ parent_id: parent }).eq('id', child).select('id');
    if (error || !data?.length) { toast('لم يُحفظ الربط: ' + (error?.message || 'لا صلاحية، أو حُذف الجهاز')); return false; }
    const r = byId(child); if (r) r.parent_id = parent;
    return true;
  } catch (e) { toast('لم يُحفظ الربط، تحقق من الإنترنت'); return false; } finally { busy = false; }
}
async function pick(id) {
  const r = byId(id); if (!r) return toast('اختر جهازاً، لا منفذاً');
  if (id === wire.id) return;
  const w = wire, tail = w.id, anchor = screenPos(tail);
  if (!byId(tail)) { // أول جهاز في الخط: سلكه من المنفذ مباشرة
    if (portOf(r) !== tail.slice(5)) return toast(`هذا الجهاز يظهر على ${portOf(r) || 'منفذ غير معروف'}، لا على هذا المنفذ`);
    const old = r.parent_id ?? null;
    if (old && !(await link(id, null)) || wire !== w) return;
    Object.assign(w, { id, first: id, n: 1 }); w.log.push({ child: old ? id : null, old, tail });
    wireText(); render(); return keep(id, anchor);
  }
  const [child, parent] = w.dir === 'in' ? [tail, id] : [id, tail];
  if (below(tree, child).includes(parent)) return toast('لا يصح: هذا الجهاز قبله في الخط نفسه');
  const old = byId(child).parent_id ?? null, next = w.dir === 'ins' ? (tree.kids.get(tail) || []).filter((x) => x !== id) : [];
  if (old === parent && !next.length) return w.dir === 'chain' ? step(w, id, anchor) : toast('موصول به أصلاً');
  if (old !== parent && !(await link(child, parent)) || wire !== w) return;
  for (const x of next) if (!(await link(x, id))) { endWire(); return toast('وُصل الجهاز، لكن لم يُنقل ما بعده. أعد المحاولة من تفاصيل الجهاز.'); }
  if (wire !== w) return;
  if (w.dir === 'in' || w.dir === 'ins') { endWire(); keep(tail, anchor); return toast('وُصل السلك'); }
  w.log.push({ child, old, tail });
  if (w.dir === 'chain') return step(w, id, anchor);
  w.n++; wireText(); render(); keep(tail, anchor);
}
function step(w, id, anchor) { w.n++; w.id = id; wireText(); render(); if (mode === 'line') keep(id, anchor); else center(id, k); } // الجهاز الجديد يصير آخر الخط
$('modeBox').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (!b || b.dataset.mode === mode) return; mode = b.dataset.mode; try { localStorage.setItem('mapMode', mode); } catch (_) { /* بدون تخزين */ } paintMode(); fit(); });
const paintMode = () => document.querySelectorAll('#modeBox [data-mode]').forEach((b) => { b.classList.toggle('on', b.dataset.mode === mode); b.setAttribute('aria-pressed', b.dataset.mode === mode); });
paintMode();

// ===== التحريك والتقريب =====
const view = $('view'); let k = 1, tx = 0, ty = 0, moved = false;
const apply = () => { view.classList.toggle('far', k < 0.62); $('stage').style.transform = `translate(${tx}px,${ty}px) scale(${k})`; };
const clampK = (v) => Math.min(2, Math.max(0.08, v));
function fit(id) {
  const vw = view.clientWidth, vh = view.clientHeight; if (!vw) return;
  // نجرب عدة ترتيبات ونأخذ أوضحها على هذه الشاشة
  const vis = visible(tree); let best = 0, pick = [per, wide];
  for (per of [3, 4, 5, 6, 8, 10, 12, 16]) for (wide of mode === 'ring' ? [900, 1300, 1800, 2400, 3200, 4500, 7000] : [0]) { const b = bounds(arrange(tree, vis)), s = Math.min((vw - 40) / b.w, (vh - 40) / b.h, 1); if (s > best * 1.03) { best = s; pick = [per, wide]; } }
  [per, wide] = pick; render();
  k = clampK(Math.min((vw - 40) / full.w, (vh - 40) / full.h, 1));
  if (id !== true && k < 0.42 && vw < 700) k = 0.42; // على الهاتف: حجم مقروء بدل إظهار كل شيء صغيراً
  // البداية يميناً: إن لم يتسع المخطط نعرض بدايته
  tx = full.w * k <= vw ? (vw - full.w * k) / 2 : vw - 20 - full.w * k; ty = Math.max(20, full.h * k < vh ? (vh - full.h * k) / 2 : 20); apply();
}
function zoomAt(f, x = view.clientWidth / 2, y = view.clientHeight / 2) { const n = clampK(k * f); tx = x - (x - tx) * n / k; ty = y - (y - ty) * n / k; k = n; apply(); }
const screenPos = (id) => { const p = pos.get(id); return p && [p.x * k + tx, p.y * k + ty]; };
function keep(id, a) { const b = screenPos(id); if (a && b) { tx += a[0] - b[0]; ty += a[1] - b[1]; apply(); } } // يبقى الجهاز مكانه على الشاشة بعد إعادة الترتيب
function center(id, z = 0.9) { const p = pos.get(id); if (!p) return; k = Math.max(k, z); tx = view.clientWidth / 2 - (p.x + p.w / 2) * k; ty = view.clientHeight / 2 - (p.y + p.h / 2) * k; apply(); }
$('zIn').onclick = () => zoomAt(1.35); $('zOut').onclick = () => zoomAt(1 / 1.35); $('zFit').onclick = () => fit(true);
view.addEventListener('wheel', (e) => { e.preventDefault(); const b = view.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - b.left, e.clientY - b.top); }, { passive: false });
const pts = new Map(); let from = null;
view.addEventListener('pointerdown', (e) => { if (e.button) return; if (!pts.size) moved = false; pts.set(e.pointerId, [e.clientX, e.clientY]); from = [e.clientX, e.clientY]; });
window.addEventListener('pointermove', (e) => {
  const p = pts.get(e.pointerId); if (!p) return;
  if (!moved && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 6 && pts.size < 2) return;
  moved = true; view.classList.add('pan');
  if (pts.size === 1) { tx += e.clientX - p[0]; ty += e.clientY - p[1]; apply(); }
  else {
    const o = [...pts].find(([i]) => i !== e.pointerId)[1], b = view.getBoundingClientRect();
    const d0 = Math.hypot(p[0] - o[0], p[1] - o[1]), d1 = Math.hypot(e.clientX - o[0], e.clientY - o[1]);
    if (d0 > 0) zoomAt(d1 / d0, (e.clientX + o[0]) / 2 - b.left, (e.clientY + o[1]) / 2 - b.top);
  }
  pts.set(e.pointerId, [e.clientX, e.clientY]);
});
const up = (e) => { pts.delete(e.pointerId); if (!pts.size) view.classList.remove('pan'); };
window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
view.addEventListener('scroll', () => { view.scrollTop = view.scrollLeft = 0; });
view.addEventListener('focusin', (e) => { const n = e.target.closest('.nd'); if (n?.matches(':focus-visible') && !pts.size) center(n.dataset.id, 0.5); });

function toggleFold(id) { const a = screenPos(id); if (!closed.delete(id)) closed.add(id); render(); keep(id, a); }
view.addEventListener('click', (e) => {
  if (moved) { moved = false; return; } // كان سحباً لا ضغطة
  const id = e.target.closest('.nd')?.dataset.id;
  if (wire) return id && pick(id);
  if (!id) { sel = null; return render(); }
  if (id === ROOT) return fit(true);
  sel = id; render(); uncover(id);
});
// إن غطّت التفاصيل الجهاز المختار نحرّك المخطط قليلاً
function uncover(id) {
  const n = view.querySelector(`[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect(), c = $('card').getBoundingClientRect(), v = view.getBoundingClientRect();
  if (!n || n.right < c.left || n.left > c.right || n.bottom < c.top || n.top > c.bottom) return;
  if (c.width > v.width * 0.6) ty -= n.bottom - c.top + 16; else tx -= n.right - c.left + 16;
  apply();
}
$('zFull').onclick = () => { const on = document.querySelector('.net').classList.toggle('full'); $('zFull').setAttribute('aria-pressed', on); fit(true); };
$('card').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if ('x' in b.dataset) { sel = null; return render(); }
  if (b.dataset.wire) return beginWire(sel, b.dataset.wire);
  if ('fold' in b.dataset) return toggleFold(sel);
  if ('cut' in b.dataset && await link(sel, null)) { render(); center(sel, k); toast('فُصل عن الخط، وما بعده بقي معه'); }
});
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (wire) endWire(); else if (document.querySelector('.net.full')) $('zFull').click(); else if (sel) { sel = null; render(); } });
$('fStatus').addEventListener('input', render);
$('q').addEventListener('input', () => { render(); const q = $('q').value.trim(), hit = q && rows.filter((r) => pos.has(r.id) && matches(r)); if (hit?.length === 1) center(hit[0].id); });
['fPart', 'named'].forEach((id) => $(id).addEventListener('change', () => { sel = null; render(); fit(); }));

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

start();
