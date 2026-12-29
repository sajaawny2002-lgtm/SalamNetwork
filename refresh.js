'use strict';
// آلية التحديث المشتركة بين صفحات المتابعة (الراوترات، الهوتسبوت، PPPoE، التنبيهات، المهام).
// - تحديث كل دقيقة والصفحة ظاهرة، وفوراً عند الرجوع إليها أو عودة الإنترنت أو إغلاق نافذة التعديل.
// - لا تحديث والصفحة مخفية (توفيراً لحصة Supabase) ولا أثناء فتح نافذة التعديل.
// - إذا فشل التحديث تبقى آخر بيانات معروضة مع تنبيه، وتُعاد المحاولة تلقائياً.
(function () {
  const $ = (id) => document.getElementById(id);
  const EVERY = 60000, MIN_GAP = 5000;
  const unit = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
  const minutes = (n) => unit(n, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة');

  window.ago = function (ts) {
    const m = Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 60000));
    if (m < 1) return 'قبل أقل من دقيقة';
    if (m < 60) return 'قبل ' + minutes(m);
    const h = Math.floor(m / 60);
    if (h < 48) return 'قبل ' + unit(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة') + (m % 60 ? ' و' + minutes(m % 60) : '');
    return 'قبل ' + unit(Math.floor(h / 24), 'يوم', 'يومين', 'أيام', 'يوماً');
  };

  // حالة الراوتر الموحّدة (صفحة الراوترات والخريطة): true متصل، false منقطع، 'wait' لم يرد في آخر فحص ولم يتأكد انقطاعه بعد، null غير معروف
  const tooOld = (t) => !t || (Date.now() - new Date(t).getTime()) / 60000 > 12;
  window.scanStale = (st) => tooOld(st?.ccr_last_ping) || tooOld(st?.last_scan_at);
  window.routerState = (r, st) => (window.scanStale(st) ? null : r.online === false && !r.down_alerted && r.last_seen && !tooOld(r.last_seen) ? 'wait'
    : r.online && tooOld(r.last_seen) ? null : r.online);

  // المشاكل المؤكدة حالياً من آخر قراءة للـ CCR (net_state). المزوّد المعطل يظهر دائماً حتى لو لم يُرصد سليماً من قبل.
  window.netIssues = function (row) {
    const d = row?.data || {}, out = [];
    for (const [k, c] of Object.entries(row?.st?.chk || {})) {
      if (!c.on || /^psu/.test(k)) continue;
      const [kind, p] = k.split(':');
      const since = c.since ? '، منذ ' + new Date(c.since).toLocaleTimeString('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' }) : '';
      const t = { cpu: ['crit', 'معالج الـ CCR مضغوط'], temp: ['crit', 'حرارة الـ CCR مرتفعة'], line_down: ['crit', 'خط الإنترنت مقطوع'], line_loss: ['warn', 'فقد في خط الإنترنت'], line_slow: ['warn', 'استجابة الإنترنت بطيئة'],
        port: ['crit', `المنفذ ${p} مقطوع`], rate: ['warn', `سرعة المنفذ ${p} انخفضت`], err: ['warn', `أخطاء متزايدة على المنفذ ${p}`], loop: ['crit', `اشتباه لوب على المنفذ ${p}`], loopx: ['crit', `اشتباه لوب بين المنفذين ${(p || '').replace('|', ' و')}`] }[kind];
      if (t) out.push({ sev: t[0], text: t[1] + since });
    }
    for (const [k, v] of Object.entries(d.psu || {})) if (v && v !== 'ok') out.push({ sev: 'warn', text: `مزوّد الطاقة ${k.slice(3)} في الـ CCR لا يعمل أو غير موصول بالكهرباء` });
    return out;
  };

  let o = null, active = false, okAt = 0, tryAt = 0, err = '', running = null, again = false;

  function bar() {
    const main = $('main');
    let el = $('fresh');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fresh';
      el.innerHTML = '<span></span><button type="button" class="btn sm sec">تحديث الآن</button>';
      el.lastChild.onclick = () => now();
      main.insertBefore(el, main.firstChild);
    }
    const t = el.firstChild;
    const src = o.source && o.source();
    if (err) {
      t.textContent = `تعذّر التحديث، وآخر تحديث ناجح ${ago(okAt)}. ستُعاد المحاولة تلقائياً.`;
      t.title = err;
    } else {
      t.textContent = src && src.ts ? `${src.label}: ${ago(src.ts)}` : 'تتحدّث الصفحة كل دقيقة';
      t.title = src && src.ts ? new Date(src.ts).toLocaleString('ar-EG-u-nu-latn') : '';
    }
    el.classList.toggle('bad', !!err);
    el.lastChild.disabled = !!running;
  }

  // طلب واحد في كل مرة: من يطلب أثناء تحميل جارٍ ينتظر تحميلاً جديداً بعده (حتى لا تعود بيانات أقدم فوق الأحدث)
  function now() {
    if (!o) return Promise.resolve(false);
    if (running) { again = true; return running; }
    running = (async () => {
      let ok;
      do {
        again = false;
        tryAt = Date.now();
        if (okAt) bar();
        try { await o.load(); ok = true; } catch (e) { ok = false; err = String((e && e.message) || e); }
      } while (again && active);
      return ok;
    })().then((ok) => {
      running = null;
      if (!active) return false;
      if (ok) {
        const first = !okAt;
        okAt = Date.now(); err = '';
        if (window.SideNav) window.SideNav.refreshBadge(o.db);
        if (first) { o.show('main'); bar(); if (o.onFirst) o.onFirst(); }
      } else if (!okAt) o.show('msg', err + ' (ستُعاد المحاولة تلقائياً)');
      if (okAt) bar();
      return ok;
    });
    if (okAt) bar();
    return running;
  }

  const blocked = () => !active || document.hidden || !!document.querySelector('dialog[open]');
  function tick() {
    if (blocked()) return;
    if (Date.now() - tryAt >= (okAt ? EVERY : 15000)) now(); else if (okAt) bar();
  }
  // عند الرجوع للصفحة: تحديث فوري
  function wake() { if (!blocked() && Date.now() - tryAt >= MIN_GAP) now(); }
  setInterval(tick, 5000);
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
  document.addEventListener('close', tick, true); // إغلاق نافذة التعديل

  let watching = false;
  window.AutoRefresh = {
    // opts: { db, show, load, source?, onFirst? } — تفشل load برمي خطأ
    start(opts) {
      o = opts; active = true; okAt = 0; err = '';
      if (!watching) {
        watching = true;
        o.db.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && active) { active = false; o.show('login'); } });
      }
      return now();
    },
    now,
    retry(fn) { setTimeout(fn, 15000); } // فشل الدخول للصفحة بسبب الشبكة
  };

  // القراءة المباشرة للسرعة (كل 5 ثوانٍ كما يرسلها برنامج المراقبة) — للهوتسبوت وPPPoE
  window.LiveTraffic = function (db, onUpdate) {
    const s = { row: null, seenAt: 0, err: '', since: Date.now() };
    let busy = false, lastPing = 0;
    s.fresh = () => !!s.row && Date.now() - s.seenAt < 20000;
    s.data = (k) => (s.row && s.row.data && s.row.data[k]) || {};
    s.badge = () => {
      const f = s.fresh(), b = $('liveBadge');
      const old = ' (تُعرض السرعة من آخر فحص محفوظ)';
      b.textContent = f ? `● مباشر، آخر قراءة قبل ${Math.max(0, Math.round((Date.now() - s.seenAt) / 1000))} ث`
        : s.err ? 'تعذّرت القراءة المباشرة: ' + s.err + old
        : Date.now() - s.since < 25000 ? 'جارٍ الاتصال بالقراءة المباشرة…'
        : 'القراءة المباشرة متوقفة، تأكد أن برنامج المراقبة يعمل على جهازك' + old;
      b.classList.toggle('on', f);
    };
    s.poll = async () => {
      if (busy || blocked() || !okAt) return;
      busy = true;
      try {
        // نُعلم المراقب أن هناك من يشاهد (يرسل القراءة 45 ثانية بعد كل إعلام)
        if (Date.now() - lastPing > 10000) { lastPing = Date.now(); db.rpc('live_ping').then(() => {}, () => {}); }
        const { data, error } = await db.from('live_traffic').select('taken_at,data').eq('id', 1).maybeSingle();
        s.err = error ? error.message || 'خطأ' : '';
        if (data) {
          // أول قراءة قد تكون قديمة: لا نعدّها مباشرة حتى تتغيّر أو يكون وقتها حديثاً
          if (!s.row ? Math.abs(Date.now() - new Date(data.taken_at)) < 20000 : s.row.taken_at !== data.taken_at) s.seenAt = Date.now();
          s.row = data;
        }
      } catch (e) { s.err = String(e.message || e); } finally { busy = false; }
      onUpdate();
    };
    setInterval(s.poll, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { s.since = Date.now(); s.poll(); } });
    return s;
  };
})();
