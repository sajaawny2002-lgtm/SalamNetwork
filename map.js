'use strict';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let rows = [], scanState = null, canEdit = false;
let sel = null;   // الجهاز المفتوحة تفاصيله
let wire = null;  // وضع الربط: { id, dir } — dir: 'out' نختار أجهزة يخرج إليها سلك من id، و'in' نختار مصدر سلك id
let busy = false;
const closed = new Set(); // فروع مطوية
const ROOT = 'ccr', W = 116, H = 88, GX = 16, GY = 36;
let per = 8, wide = Infinity; // أجهزة الصف الواحد وعرض صف المنافذ: يختارهما fit() حسب شكل الشاشة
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
// ترتيب تلقائي: صف واحد تحت المصدر، وإن كثرت الأجهزة تتوزع على صفوف يمين السلك الرئيسي ويساره
function layout(t, id, vis) {
  const [w, h] = size(id);
  let kids = closed.has(id) ? [] : (t.kids.get(id) || []).filter((k) => vis.has(k));
  if (!kids.length) return { id, w, h, x: w / 2, rows: [] };
  const box = kids.map((k) => layout(t, k, vis));
  if (id !== ROOT) box.sort((a, b) => !!b.rows.length - !!a.rows.length); // الفروع الكبيرة قرب المصدر
  const max = id === ROOT ? wide : per * (W + GX), lines = [[]];
  let cur = 0;
  for (const b of box) { if (cur && cur + b.w > max) { lines.push([]); cur = 0; } lines[lines.length - 1].push(b); cur += b.w + GX; }
  const sum = (l) => l.reduce((s, b) => s + b.w + GX, -GX);
  let y = h + GY, half = 0;
  const single = lines.length === 1, out = [];
  for (const l of lines) {
    let right = [], left = [];
    if (single) left = l; else { let a = 0, b = 0; for (const x of l) if (a <= b) { right.push(x); a += x.w + GX; } else { left.push(x); b += x.w + GX; } }
    out.push({ y, l, left, right });
    half = Math.max(half, single ? sum(l) / 2 : Math.max(sum(left), sum(right)) + GX);
    y += Math.max(...l.map((b) => b.h)) + GY;
  }
  half = Math.max(half, w / 2);
  for (const o of out) {
    if (single) { let x = half - sum(o.l) / 2; for (const b of o.l) { b.ox = x; x += b.w + GX; } }
    else { let x = half + GX; for (const b of o.right) { b.ox = x; x += b.w + GX; } x = half - GX; for (const b of o.left) { x -= b.w; b.ox = x; x -= GX; } }
  }
  return { id, w: half * 2, h: y - GY, x: half, rows: out };
}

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
  const vis = visible(t), box = layout(t, ROOT, vis), paths = [], html = [];
  pos = new Map(); full = { w: box.w, h: box.h };
  const bad = wire ? new Set(wire.dir === 'in' ? [wire.id, ...below(t, wire.id)] : [wire.id, ...above(t, wire.id)]) : null; // لا يُربط الجهاز بنفسه ولا بما يصنع حلقة
  (function place(b, ox, oy) {
    const [w, h] = size(b.id), cx = ox + b.x, x = cx - w / 2, r = t.ids.get(b.id), s = r ? stateOf(r) : '';
    pos.set(b.id, { x, y: oy, w, h });
    const total = below(t, b.id).length, fold = closed.has(b.id) && total ? `<span class="more">+${total}</span>` : '';
    if (b.id === ROOT) html.push(`<button type="button" class="nd ccr" data-id="${ROOT}" style="left:${x}px;top:${oy}px" aria-label="الـ CCR">${ICON}CCR</button>`);
    else if (!r) html.push(`<button type="button" class="nd port" data-id="${esc(b.id)}" aria-expanded="${!closed.has(b.id)}" style="left:${x}px;top:${oy}px"><b>${esc(b.id.slice(5) || '؟')}</b><small>${b.id === 'port:' ? 'بلا منفذ معروف' : count(total)}</small>${fold}</button>`);
    else {
      const down = s === 'off' && !cause(t, b.id) && below(t, b.id).some((k) => stateOf(t.ids.get(k)) === 'off');
      const cls = [s, down ? 'root' : '', wire ? (b.id === wire.id ? 'sel' : bad.has(b.id) ? 'no' : '') : sel === b.id ? 'sel' : '', !wire && !matches(r) ? 'dim' : ''].filter(Boolean).join(' ');
      html.push(`<button type="button" class="nd ${cls}" data-id="${esc(b.id)}" style="left:${x}px;top:${oy}px" aria-label="${esc(nameOf(r))}، ${STATE[s]}"><span class="mk">${MARK[s]}</span>${ICON}<span class="nm">${r.auto_added ? `<bdi dir="ltr">${esc(nameOf(r)).replace(/^(\d+\.\d+\.)/, '<u>$1</u>')}</bdi>` : esc(nameOf(r))}</span>${r.auto_added ? '' : `<small>${esc(r.ip)}</small>`}${fold}</button>`);
    }
    if (b.rows.length) {
      const last = b.rows[b.rows.length - 1];
      if (b.rows.length > 1) paths.push(['bus', `M${cx} ${oy + h}V${oy + last.y - GY / 2}`]);
      for (const o of b.rows) for (const k of o.l) {
        const kx = ox + k.ox + k.x, ky = oy + o.y, by = ky - GY / 2, kr = t.ids.get(k.id);
        // صفوف كثيرة: الخط الأفقي مشترك، فلا يأخذ لون جهاز بعينه
        if (b.rows.length > 1) { paths.push(['bus', `M${cx} ${by}H${kx}`], [kr ? stateOf(kr) : 'bus', `M${kx} ${by}V${ky}`, k.id]); }
        else paths.push([kr ? stateOf(kr) : 'bus', `M${cx} ${oy + h}V${by}` + bend(cx, kx, by, ky), k.id]);
        place(k, ox + k.ox, ky);
      }
    }
  })(box, 0, 0);
  const order = { off: 0, wait: 1, unk: 2, on: 3, bus: 4 }; // الجزء المشترك من السلك يبقى بلون الواصل
  paths.sort((a, b) => order[a[0]] - order[b[0]]);
  $('wires').setAttribute('width', full.w); $('wires').setAttribute('height', full.h);
  $('wires').innerHTML = paths.map(([c, d, id]) => `<path class="${c}${id && id === (wire?.id || sel) ? ' hot' : ''}" d="${d}"/>`).join('');
  const focus = document.activeElement?.closest?.('.nd')?.dataset.id;
  $('nodes').innerHTML = html.join('');
  if (focus) $('nodes').querySelector(`[data-id="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  card();
}
const above = (t, id) => { const out = []; let p = t.parent.get(id); while (p && t.ids.has(p)) { out.push(p); p = t.parent.get(p); } return out; };
// سلك أفقي ثم نازل بزاوية مستديرة
function bend(cx, kx, by, ky) { const d = kx - cx, r = Math.min(10, Math.abs(d)); return Math.abs(d) < 1 ? `V${ky}` : `H${kx - Math.sign(d) * r}Q${kx} ${by} ${kx} ${by + r}V${ky}`; }

// ===== تفاصيل الجهاز =====
function card() {
  const el = $('card'), r = sel && byId(sel);
  el.classList.toggle('hidden', !r || !!wire);
  if (!r || wire) return;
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
    <div class="acts">${canEdit ? `<button type="button" class="btn sm" data-out>أضف أجهزة يخرج إليها سلك</button><button type="button" class="btn sm sec" data-in>غيّر مصدر السلك</button>${src ? '<button type="button" class="btn sm sec" data-cut>افصله وأعده إلى المنفذ</button>' : ''}` : ''}
    ${out ? `<button type="button" class="btn sm sec" data-fold>${closed.has(r.id) ? 'أظهر ما بعده' : 'أخفِ ما بعده'}</button>` : ''}<a class="btn sm sec" href="routers.html?ip=${encodeURIComponent(r.ip || '')}">افتح في صفحة الراوترات</a></div>`;
  if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; }
}

// ===== ربط الأسلاك =====
function beginWire(id, dir) {
  wire = { id, dir, n: 0 }; sel = id;
  wireText(); $('wireBar').classList.remove('hidden'); render();
}
function wireText() {
  const r = byId(wire.id); if (!r) return endWire();
  $('wireText').textContent = wire.dir === 'in' ? `اضغط على الجهاز الذي يأتي منه سلك «${nameOf(r)}».` : `اضغط على كل جهاز يصله سلك من «${nameOf(r)}»${wire.n ? `، وُصل ${wire.n} حتى الآن` : ''}. اضغط «تم» عند الانتهاء.`;
  $('wireEnd').textContent = wire.dir === 'in' ? 'إلغاء' : 'تم';
}
function endWire() { wire = null; $('wireBar').classList.add('hidden'); render(); }
$('wireEnd').onclick = endWire;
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
  if (!byId(id)) return toast('اختر جهازاً، لا منفذاً');
  if (id === wire.id) return;
  const w = wire, [child, parent] = w.dir === 'in' ? [w.id, id] : [id, w.id];
  if (child === parent || below(tree, child).includes(parent)) return toast('لا يصح: هذا يصنع حلقة بين الجهازين');
  if (byId(child).parent_id === parent) return toast('موصول به أصلاً');
  const anchor = screenPos(w.id);
  if (!(await link(child, parent)) || wire !== w) return;
  w.n++; if (w.dir === 'in') { endWire(); toast('وُصل السلك'); } else { wireText(); render(); }
  keep(w.id, anchor);
}

// ===== التحريك والتقريب =====
const view = $('view'); let k = 1, tx = 0, ty = 0, moved = false;
const apply = () => { view.classList.toggle('far', k < 0.62); $('stage').style.transform = `translate(${tx}px,${ty}px) scale(${k})`; };
const clampK = (v) => Math.min(2, Math.max(0.08, v));
function fit(id) {
  const vw = view.clientWidth, vh = view.clientHeight; if (!vw) return;
  // نجرب عدة ترتيبات ونأخذ أوضحها على هذه الشاشة
  const vis = visible(tree); let best = 0, pick = [per, wide];
  for (per of [3, 4, 5, 6, 8, 10, 12]) for (wide of [Infinity, 3200, 2400, 1700, 1100]) { const b = layout(tree, ROOT, vis), s = Math.min((vw - 40) / b.w, (vh - 40) / b.h, 1); if (s > best * 1.03) { best = s; pick = [per, wide]; } }
  [per, wide] = pick; render();
  k = clampK(Math.min((vw - 40) / full.w, (vh - 40) / full.h, 1));
  if (id !== true && k < 0.42 && vw < 700) k = 0.42; // على الهاتف: حجم مقروء بدل إظهار كل شيء صغيراً
  const c = pos.get(ROOT);
  tx = full.w * k <= vw ? (vw - full.w * k) / 2 : vw / 2 - (c.x + c.w / 2) * k; ty = 20; apply();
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
  if (id.startsWith('port:')) return toggleFold(id);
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
  if ('out' in b.dataset) return beginWire(sel, 'out');
  if ('in' in b.dataset) return beginWire(sel, 'in');
  if ('fold' in b.dataset) return toggleFold(sel);
  if ('cut' in b.dataset && await link(sel, null)) { render(); center(sel, k); toast('عاد إلى المنفذ'); }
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
