'use strict';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VIEW = 'mapView_v1';
let rows = [], scanState = null, canEdit = false, tab = 'no', tabPicked = false;
let map = null, moving = null; // moving: { id, marker } أثناء تحديد مكان جهاز
const marks = new Map(); // id → علامة الجهاز على الخريطة

function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 3200); }
function show(which, text) {
  $('msg').classList.toggle('hidden', which !== 'msg');
  $('login').classList.toggle('hidden', which !== 'login');
  $('main').classList.toggle('hidden', which !== 'main');
  if (text) $('msg').textContent = text;
  if (which === 'main' && map) map.invalidateSize();
}
const STATE = { on: 'متصل', off: 'منقطع', wait: 'لم يرد في آخر فحص', unk: 'غير مؤكد' };
const stateOf = (r) => { const o = window.routerState(r, scanState); return o === true ? 'on' : o === false ? 'off' : o === 'wait' ? 'wait' : 'unk'; };
const nameOf = (r) => (r.auto_added ? r.ip || 'جهاز جديد' : r.location || r.model);
const placed = (r) => r.lat != null && r.lng != null;

async function start() {
  if (!db || !window.L) return show('msg', 'تعذر تحميل الصفحة كاملة، تحقق من الاتصال بالإنترنت ثم أعد فتحها.');
  const session = await window.ensureSession(db);
  if (!session) return show('login');
  const { data: role, error } = await db.from('user_roles').select('role, perms').eq('user_id', session.user.id).maybeSingle();
  if (error) { AutoRefresh.retry(start); return show('msg', 'تعذر التحقق من الصلاحية: ' + error.message + ' (ستُعاد المحاولة تلقائياً)'); }
  const lvl = role?.role === 'owner' ? 'edit' : role?.role === 'employee' ? (role.perms?.routers ?? 'edit') : 'none';
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  canEdit = lvl === 'edit';
  await AutoRefresh.start({ db, show, load, source: () => ({ label: 'آخر فحص للأجهزة', ts: scanState?.last_scan_at }), onFirst: openMap });
}

async function load() {
  const [r, st] = await Promise.all([db.from('routers').select('id,model,location,ip,status,fault_type,online,last_seen,down_alerted,auto_added,lat,lng'), db.from('monitor_state').select('*').eq('id', 1).maybeSingle()]);
  if (r.error || st.error) throw new Error('تعذر التحميل: ' + (r.error || st.error).message);
  rows = r.data; scanState = st.data;
  render();
}

function openMap() {
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 18, attribution: 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | Esri, Maxar, Earthstar Geographics, and the GIS User Community' });
  const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' });
  let v = {};
  try { v = JSON.parse(localStorage.getItem(VIEW) || '{}') || {}; } catch (_) { /* بدون تخزين */ }
  map = L.map('map', { zoomControl: false, layers: [v.layer === 'streets' ? streets : sat] });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  L.control.zoom({ position: 'topleft', zoomInTitle: 'تكبير', zoomOutTitle: 'تصغير' }).addTo(map);
  L.control.layers({ 'قمر صناعي': sat, 'شوارع': streets }, null, { position: 'topright', collapsed: false }).addTo(map);
  const pts = rows.filter(placed).map((r) => [r.lat, r.lng]);
  if (Array.isArray(v.c)) map.setView(v.c, v.z);
  else if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 17 });
  else map.setView([31.85, 35.1], 9); // لا أماكن بعد: نظرة عامة، ثم يقرّب المستخدم إلى منطقته
  const save = () => { const c = map.getCenter(); try { localStorage.setItem(VIEW, JSON.stringify({ c: [c.lat, c.lng], z: map.getZoom(), layer: map.hasLayer(streets) ? 'streets' : 'sat' })); } catch (_) { /* بدون تخزين */ } };
  map.on('moveend baselayerchange', save);
  map.on('zoomend', labels);
  map.on('click', (e) => { if (moving) setSpot(e.latlng); });
  render();
}

// الأسماء تظهر عند التقريب فقط حتى لا تغطي الخريطة
function labels() { const on = map.getZoom() >= 16; marks.forEach((m) => (on ? m.openTooltip() : m.closeTooltip())); }

const matches = (r) => {
  const q = $('q').value.trim().toLowerCase(), f = $('fStatus').value;
  return (!f || stateOf(r) === f) && (!q || [r.location, r.model, r.ip].some((v) => String(v || '').toLowerCase().includes(q)));
};

function popup(r) {
  const s = stateOf(r), ip = r.ip && /^[\w.\-:]+$/.test(r.ip) ? `<a class="ip" href="http://${esc(r.ip)}" target="_blank" rel="noopener">${esc(r.ip)}</a>` : esc(r.ip || '—');
  return `<span class="st ${s === 'unk' ? '' : s}">${STATE[s]}</span><h3>${esc(nameOf(r))}</h3>
    ${r.auto_added ? '' : `<div class="row"><span>النوع</span><span>${esc(r.model)}</span></div>`}
    <div class="row"><span>العنوان</span>${ip}</div>
    <div class="row"><span>آخر ظهور</span><span>${r.last_seen ? esc(ago(r.last_seen)) : 'غير معروف'}</span></div>
    ${r.status === 'fault' ? `<div class="row"><span>العطل</span><span class="off-txt">${esc(r.fault_type || 'فيه عطل')}</span></div>` : ''}
    <div class="acts"><a class="btn sm sec" href="routers.html?ip=${encodeURIComponent(r.ip || '')}">فتح الجهاز</a>${canEdit ? `<button type="button" class="btn sm sec" data-move="${esc(r.id)}">تغيير المكان</button><button type="button" class="btn sm danger" data-unpin="${esc(r.id)}">إزالة</button>` : ''}</div>`;
}

function render() {
  const n = (s) => rows.filter((r) => stateOf(r) === s).length;
  $('nAll').textContent = rows.length; $('nOn').textContent = n('on'); $('nOff').textContent = n('off'); $('nWait').textContent = n('wait');
  const stale = window.scanStale(scanState);
  $('stale').classList.toggle('hidden', !stale);
  if (stale) $('stale').textContent = `الحالات غير مؤكدة الآن: ${scanState?.last_scan_at ? 'آخر فحص ' + ago(scanState.last_scan_at) : 'لم يصل أي فحص بعد'}. تأكد أن برنامج المراقبة يعمل على جهازك.`;

  if (map) {
    const seen = new Set();
    for (const r of rows) {
      if (!placed(r)) continue;
      seen.add(r.id);
      const s = stateOf(r), dim = !matches(r) || (moving && moving.id !== r.id);
      let m = marks.get(r.id);
      if (!m) {
        m = L.marker([r.lat, r.lng], { keyboard: true, icon: L.divIcon({ className: '' }) }).addTo(map);
        m.bindTooltip('', { permanent: true, direction: 'bottom', offset: [0, 10], className: 'apn' }).bindPopup('', { maxWidth: 300 });
        m.on('click', () => { if (moving) m.closePopup(); });
        marks.set(r.id, m); m.key = '';
      }
      m.setLatLng([r.lat, r.lng]);
      const key = s + dim;
      if (m.key !== key) { m.key = key; m.setIcon(L.divIcon({ className: '', html: `<i class="ap ${s}${dim ? ' dim' : ''}"></i>`, iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -10] })); }
      const el = m.getElement(); if (el) { el.setAttribute('aria-label', `${nameOf(r)}، ${STATE[s]}`); el.title = `${nameOf(r)}، ${STATE[s]}`; }
      m.setZIndexOffset(s === 'off' ? 1000 : s === 'wait' ? 500 : 0); // المنقطع فوق غيره
      m.setTooltipContent(esc(nameOf(r)));
      const html = popup(r); if (m.html !== html) { m.html = html; m.setPopupContent(html); }
    }
    marks.forEach((m, id) => { if (!seen.has(id)) { m.remove(); marks.delete(id); } });
    labels();
  }

  const no = rows.filter((r) => !placed(r)), yes = rows.filter(placed);
  const hint = canEdit && !moving && !yes.length;
  if ($('hint').classList.contains('hidden') === hint) { $('hint').classList.toggle('hidden', !hint); map?.invalidateSize(); } // تغيّر ارتفاع الخريطة
  if (!tabPicked && !no.length) tab = 'yes';
  $('cNo').textContent = `(${no.length})`; $('cYes').textContent = `(${yes.length})`;
  document.querySelectorAll('.map-list [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  const rank = { off: 0, wait: 1, unk: 2, on: 3 };
  // بلا مكان: المسمّاة أولاً لأنها الأسهل. على الخريطة: المنقطعة أولاً
  const list = (tab === 'no' ? no : yes).filter(matches).sort((a, b) => (tab === 'no' ? a.auto_added - b.auto_added : rank[stateOf(a)] - rank[stateOf(b)]) || nameOf(a).localeCompare(nameOf(b), 'ar', { numeric: true }));
  $('devs').innerHTML = list.map((r) => { const s = stateOf(r);
    return `<li><i class="ap ${s}" role="img" aria-label="${STATE[s]}"></i><div><b>${r.auto_added ? `<span class="ip">${esc(nameOf(r))}</span>` : esc(nameOf(r))}</b><small>${r.auto_added ? 'بحاجة لتسمية' : `<span class="ip">${esc(r.ip)}</span>`}${s === 'off' && r.last_seen ? ' · ' + esc(ago(r.last_seen)) : ''}</small></div>
      ${tab === 'yes' ? `<button type="button" class="btn sm sec" data-go="${esc(r.id)}">عرض</button>` : canEdit ? `<button type="button" class="btn sm sec" data-move="${esc(r.id)}">حدّد مكانه</button>` : ''}</li>`; }).join('')
    || `<li class="none">${rows.length && !(tab === 'no' ? no : yes).length ? (tab === 'no' ? 'كل الأجهزة على الخريطة.' : 'لم تحدد مكان أي جهاز بعد. ابدأ من «بلا مكان».') : 'لا توجد أجهزة مطابقة.'}</li>`;
}

// ===== تحديد المكان: اضغط على الخريطة أو استخدم موقع الهاتف، ثم احفظ =====
function beginMove(id) {
  const r = rows.find((x) => x.id === id);
  if (!r || !canEdit) return;
  endMove();
  map.closePopup();
  moving = { id, marker: null };
  document.querySelector('.map-box').classList.add('placing');
  $('place').classList.remove('hidden');
  $('placeText').textContent = `اضغط على مكان «${nameOf(r)}» في الخريطة، أو استخدم «موقعي الآن» وأنت واقف عنده.`;
  $('placeSave').disabled = true;
  map.invalidateSize();
  if (placed(r)) map.setView([r.lat, r.lng], Math.max(map.getZoom(), 17));
  document.querySelector('.map-box').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  render();
}
function setSpot(ll, note) {
  if (!moving.marker) {
    moving.marker = L.marker(ll, { draggable: true, zIndexOffset: 2000, icon: L.divIcon({ className: '', html: '<i class="ap new"></i>', iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(map);
  } else moving.marker.setLatLng(ll);
  $('placeSave').disabled = false;
  const r = rows.find((x) => x.id === moving.id);
  $('placeText').textContent = `${note || ''}اسحب النقطة الزرقاء لتعديل مكان «${r ? nameOf(r) : ''}»، ثم اضغط «حفظ المكان».`;
}
function endMove() {
  if (!moving) return;
  moving.marker?.remove(); moving = null;
  document.querySelector('.map-box').classList.remove('placing');
  $('place').classList.add('hidden');
  map.invalidateSize();
}
$('placeX').onclick = () => { endMove(); render(); };
$('placeGps').onclick = () => {
  if (!navigator.geolocation) return toast('هذا الجهاز لا يدعم تحديد الموقع');
  const want = moving, b = $('placeGps'); b.disabled = true;
  navigator.geolocation.getCurrentPosition((p) => {
    b.disabled = false;
    if (!moving || moving !== want) return;
    const ll = [p.coords.latitude, p.coords.longitude], acc = Math.round(p.coords.accuracy);
    map.setView(ll, 18);
    setSpot(ll, acc > 50 ? `الموقع تقريبي (بفارق نحو ${acc} متر)، فصحّحه. ` : `بدقة نحو ${acc} متر. `);
  }, (e) => { b.disabled = false; toast(e.code === 1 ? 'لم يُسمح بالموقع. اسمح به من إعدادات المتصفح، أو اضغط على الخريطة.' : 'تعذر تحديد الموقع، اضغط المكان على الخريطة.'); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
};
async function savePos(id, lat, lng) {
  const { data, error } = await db.from('routers').update({ lat, lng }).eq('id', id).select('id');
  if (error || !data?.length) { toast('لم يُحفظ المكان: ' + (error?.message || 'لا صلاحية، أو حُذف الجهاز')); return false; }
  const r = rows.find((x) => x.id === id); if (r) { r.lat = lat; r.lng = lng; }
  return true;
}
$('placeSave').onclick = async () => {
  if (!moving?.marker) return;
  const { lat, lng } = moving.marker.getLatLng().wrap(), b = $('placeSave');
  b.disabled = true;
  const ok = await savePos(moving.id, +lat.toFixed(6), +lng.toFixed(6));
  if (!ok) { b.disabled = false; return; }
  endMove(); render(); toast('حُفظ المكان');
};

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-move],[data-go],[data-unpin],[data-tab]');
  if (!b) return;
  if (b.dataset.tab) { if (!b.closest('.map-list')) return; tab = b.dataset.tab; tabPicked = true; return render(); }
  if (b.dataset.move) return beginMove(b.dataset.move);
  if (b.dataset.go) {
    const m = marks.get(b.dataset.go); if (!m) return;
    endMove();
    document.querySelector('.map-box').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 17)); return m.openPopup();
  }
  b.disabled = true;
  if (await savePos(b.dataset.unpin, null, null)) { map.closePopup(); render(); toast('أُزيل من الخريطة، والجهاز باقٍ في القائمة'); } else b.disabled = false;
});
['q', 'fStatus'].forEach((id) => $(id).addEventListener('input', render));

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

start();
