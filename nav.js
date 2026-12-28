'use strict';
// التنقل المشترك: قائمة جانبية واحدة لكل الصفحات، وشريط سفلي في الهاتف، والمظهر الفاتح/الداكن.
// يخفي ما لا صلاحية لك عليه (اعتماداً على الصلاحيات المخزّنة من الصفحة الرئيسية)، والحماية الفعلية في قاعدة البيانات.
(function () {
  const I = {
    home: '<path d="M4 19V10M10 19V5M16 19v-7M21 19H3"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>',
    router: '<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01M11 16.5h.01M17 13V9M13.5 6.5a5 5 0 0 1 7 0"/>',
    wifi: '<path d="M2.5 9.5a14 14 0 0 1 19 0M5.8 13a9 9 0 0 1 12.4 0M9 16.3a4.5 4.5 0 0 1 6 0M12 19.5h.01"/>',
    pulse: '<path d="M2.5 12h4l2.5-7 5 14 2.5-7h5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
    box: '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5zM3.5 7.5 12 12l8.5-4.5M12 12v9"/>',
    check: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    tag: '<path d="M12.5 3.5H20v7.5l-9 9L3.5 12.5zM16 8h.01"/>',
    log: '<path d="M6 3h9l4 4v14H6zM9 11h7M9 15h7"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
    out: '<path d="M10 4H5v16h5M14 8l-4 4 4 4M10 12h10"/>',
    key: '<circle cx="8" cy="15.5" r="4.5"/><path d="m11.3 12.2 8.2-8.2M16 7.5l3 3"/>',
    theme: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>'
  };
  const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
  // sec: قسم داخل الصفحة الرئيسية، href: صفحة مستقلة، owner: للمدير فقط
  const GROUPS = [
    { t: 'المتابعة', items: [
      { sec: 'overview', label: 'الرئيسية', title: 'نظرة عامة', icon: 'home', owner: true },
      { href: 'alerts.html', label: 'التنبيهات', icon: 'bell', perm: 'alerts', badge: true },
      { href: 'health.html', label: 'صحة الشبكة', icon: 'pulse', perm: 'health' },
      { href: 'routers.html', label: 'الراوترات', icon: 'router', perm: 'routers' },
      { href: 'hotspot.html', label: 'الهوتسبوت', icon: 'wifi', perm: 'hotspot' },
      { href: 'pppoe.html', label: 'اشتراكات PPPoE', short: 'PPPoE', icon: 'globe', perm: 'pppoe' }] },
    { t: 'العمل اليومي', items: [
      { sec: 'operations', label: 'بيع وشراء ومصاريف', emp: 'تسجيل عملية بيع', short: 'العمليات', icon: 'plus', perm: 'operations' },
      { sec: 'inventory', label: 'المخزون والذمم', icon: 'box', owner: true },
      { href: 'tasks.html', label: 'المهام', icon: 'check', perm: 'tasks' }] },
    { t: 'الإدارة', items: [
      { sec: 'catalog', label: 'الباقات والموزعون', icon: 'tag', owner: true },
      { sec: 'logs', label: 'السجلات والنسخ الاحتياطي', icon: 'log', owner: true },
      { sec: 'users', label: 'المستخدمون والصلاحيات', icon: 'users', owner: true }] }
  ];
  const DEF = { routers: 'edit', hotspot: 'view', pppoe: 'edit', tasks: 'own', alerts: 'view', health: 'view' };
  const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const isIndex = here === 'index.html' || !/\.html$/.test(here);
  const root = document.documentElement;
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (_) { /* بدون تخزين */ } return null; };
  let count = 0;
  const themeTop = document.createElement('button'); // زر النهاري/الداكن في أعلى كل صفحة
  themeTop.type = 'button'; themeTop.className = 'menu-btn theme-top';

  // الترحيب حسب ساعة الجهاز: من 4 فجراً حتى الظهر صباح الخير، وبعدها مساء الخير
  const greeting = () => { const h = new Date().getHours(); return h >= 4 && h < 12 ? 'صباح الخير' : 'مساء الخير'; };
  function paintGreeting() {
    const now = new Date();
    document.querySelectorAll('[data-greet]').forEach((el) => { el.textContent = greeting(); });
    document.querySelectorAll('[data-clock]').forEach((el) => {
      el.textContent = now.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }) + '، ' + now.toLocaleTimeString('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' });
    });
  }
  const loginBox = document.querySelector('#login h3'); // نموذج الدخول في الصفحات الفرعية
  if (loginBox) loginBox.insertAdjacentHTML('beforebegin', '<div class="hello-in"><b data-greet></b><span data-clock></span></div>');
  paintGreeting();
  setInterval(paintGreeting, 15000);
  document.addEventListener('visibilitychange', paintGreeting);

  function roleInfo() {
    let c = {};
    try { c = JSON.parse(store('networkSalesRole_v1') || '{}') || {}; } catch (_) { /* تالف */ }
    return c;
  }
  const can = (i, c) => c.role === 'owner' || (!i.owner && (!i.perm || (c.perms?.[i.perm] ?? DEF[i.perm]) !== 'none'));
  const text = (i, c, short) => (i.emp && c.role === 'employee' ? (short ? 'بيع' : i.emp) : (short && i.short) || i.label);

  const side = document.createElement('aside');
  side.className = 'side';
  side.id = 'appSidebar';
  side.setAttribute('aria-label', 'القائمة الرئيسية');
  const back = document.createElement('div');
  back.className = 'side-back';
  back.onclick = () => open(false);
  const tabs = document.createElement('nav');
  tabs.className = 'tabbar';
  tabs.setAttribute('aria-label', 'التنقل السريع');
  document.body.classList.add('has-side');
  document.body.append(side, back, tabs);

  const badge = (i) => (i.badge ? `<span class="nb${count ? '' : ' hidden'}">${count > 99 ? '99+' : count}</span>` : '');
  function link(i, c) {
    const on = i.href === here;
    const inner = `${svg(i.icon)}<span class="lbl">${text(i, c)}</span>${badge(i)}`;
    return i.sec && isIndex ? `<button type="button" class="nav-item" data-section="${i.sec}" data-title="${i.title || text(i, c)}">${inner}</button>`
      : `<a class="nav-item${on ? ' active' : ''}"${on ? ' aria-current="page"' : ''} href="${i.href || 'index.html#' + i.sec}">${inner}</a>`;
  }
  function render() {
    const c = roleInfo();
    side.innerHTML = `<a class="brand" href="index.html"><img src="icons/icon-192.png" alt="" /><span>إدارة الشبكة<small>المتابعة والمبيعات</small></span></a>`
      + GROUPS.map((g) => { const l = g.items.filter((i) => can(i, c)); return l.length ? `<nav class="navgrp" aria-label="${g.t}"><span>${g.t}</span>${l.map((i) => link(i, c)).join('')}</nav>` : ''; }).join('')
      + `<div class="side-foot"><button type="button" class="nav-item" id="acctBtn">${svg('key')}<span class="lbl">تغيير كلمة المرور</span></button><button type="button" class="nav-item" id="themeBtn">${svg('theme')}<span class="lbl"></span></button>${isIndex ? `<button type="button" class="nav-item" id="outBtn">${svg('out')}<span class="lbl">تسجيل الخروج</span></button>` : ''}</div>`;
    const all = GROUPS.flatMap((g) => g.items).filter((i) => can(i, c));
    const order = ['overview', 'operations', 'alerts.html', 'routers.html', 'hotspot.html', 'pppoe.html', 'tasks.html'];
    const main = order.map((k) => all.find((i) => (i.sec || i.href) === k)).filter((i) => i && !(i.sec === 'operations' && c.role === 'owner')).slice(0, 4);
    tabs.innerHTML = main.map((i) => `<a href="${i.href || 'index.html#' + i.sec}"${i.sec ? ` data-tab="${i.sec}"` : ''}${i.href === here ? ' class="on" aria-current="page"' : ''}>${svg(i.icon)}<span>${text(i, c, true)}</span>${badge(i)}</a>`).join('')
      + `<button type="button" id="moreBtn">${svg('menu')}<span>المزيد</span></button>`;
    paintTheme();
  }
  const wide = () => window.innerWidth >= 1024;
  function open(on) { document.body.classList.toggle('side-open', on); }
  function toggle() {
    if (!wide()) return open(!document.body.classList.contains('side-open'));
    const col = document.body.classList.toggle('side-collapsed');
    store('sideCollapsed', col ? '1' : '0');
  }
  function paintTheme() {
    const dark = root.dataset.theme === 'dark';
    const l = document.querySelector('#themeBtn .lbl');
    const name = dark ? 'الوضع النهاري' : 'الوضع الداكن';
    if (l) l.textContent = name;
    themeTop.innerHTML = svg(dark ? 'sun' : 'moon'); themeTop.title = name; themeTop.setAttribute('aria-label', name);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#121d31' : '#ffffff');
  }
  function flipTheme() { root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; store('uiTheme', root.dataset.theme); paintTheme(); }
  themeTop.onclick = flipTheme;
  side.addEventListener('click', (e) => {
    if (e.target.closest('#themeBtn')) return flipTheme();
    if (e.target.closest('#acctBtn')) { open(false); return openAccount(); }
    if (e.target.closest('#outBtn')) { open(false); return document.getElementById('logoutBtn').click(); }
    const b = e.target.closest('[data-section]');
    if (b) { window.switchSection(b.dataset.section); open(false); }
  });
  tabs.addEventListener('click', (e) => { if (e.target.closest('#moreBtn')) open(true); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });

  // كل مستخدم يغيّر كلمة مروره بنفسه: نتأكد من الحالية أولاً، ثم نغيّرها ونغلق جلساته على الأجهزة الأخرى
  const PASS = [['acOld', 'كلمة المرور الحالية', 'current-password'], ['acNew', 'كلمة المرور الجديدة (8 أحرف على الأقل)', 'new-password'], ['acRep', 'تكرار كلمة المرور الجديدة', 'new-password']];
  async function openAccount() {
    const c = typeof db === 'undefined' ? null : db; // عميل Supabase الذي أنشأته الصفحة
    const s = c && (await c.auth.getSession()).data.session;
    if (!s) return alertBox('سجّل الدخول أولاً لتغيير كلمة المرور.');
    const d = document.createElement('dialog');
    d.className = 'acct';
    d.innerHTML = `<form method="dialog"><h2>تغيير كلمة المرور</h2><p class="acct-mail" dir="ltr"></p>
      <input type="email" autocomplete="username" hidden />
      ${PASS.map(([id, l, a]) => `<label for="${id}">${l}</label><input id="${id}" type="password" dir="ltr" required autocomplete="${a}" />`).join('')}
      <label class="acct-show"><input type="checkbox" /> إظهار كلمات المرور</label>
      <p class="acct-err" role="alert"></p>
      <div class="acct-acts"><button type="button" class="acct-x">إلغاء</button><button type="submit" class="acct-ok">حفظ</button></div></form>`;
    document.body.append(d);
    const q = (x) => d.querySelector(x), err = (t) => { q('.acct-err').textContent = t; };
    q('.acct-mail').textContent = q('[type=email]').value = s.user.email || '';
    q('[type=checkbox]').onchange = (e) => PASS.forEach(([id]) => { q('#' + id).type = e.target.checked ? 'text' : 'password'; });
    q('.acct-x').onclick = () => d.close();
    d.addEventListener('close', () => d.remove());
    q('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const [old, nw, rep] = PASS.map(([id]) => q('#' + id).value);
      if (nw.length < 8) return err('كلمة المرور الجديدة قصيرة، المطلوب 8 أحرف على الأقل.');
      if (nw !== rep) return err('كلمتا المرور الجديدتان غير متطابقتين.');
      if (nw === old) return err('كلمة المرور الجديدة مطابقة للحالية.');
      const ok = q('.acct-ok'); ok.disabled = true; err('');
      const why = (x) => (/fetch|network|timeout/i.test(x.name + x.message) ? 'تعذر الاتصال، تحقق من الإنترنت وحاول مجدداً.' : /rate|too many/i.test(x.message) ? 'محاولات كثيرة، انتظر دقائق ثم حاول.' : '');
      try {
        let r = await c.auth.signInWithPassword({ email: s.user.email, password: old });
        if (r.error) return err(why(r.error) || 'كلمة المرور الحالية غير صحيحة.');
        r = await c.auth.updateUser({ password: nw });
        if (r.error) return err(why(r.error) || (/weak|pwned|character/i.test(r.error.message) ? 'كلمة المرور ضعيفة أو معروفة، اختر غيرها.' : 'لم تتغير كلمة المرور: ' + r.error.message));
        const o = await c.auth.signOut({ scope: 'others' }).catch((x) => ({ error: x }));
        d.close();
        alertBox(o.error ? 'تغيّرت كلمة المرور.' : 'تغيّرت كلمة المرور، وعلى أجهزتك الأخرى تسجيل الدخول من جديد.');
      } catch (x) { err(why(x) || 'لم تتغير كلمة المرور: ' + x.message); } finally { ok.disabled = false; }
    });
    d.showModal();
  }
  function alertBox(t) {
    const el = document.createElement('div');
    el.className = 'acct-note'; el.setAttribute('role', 'status'); el.textContent = t;
    document.body.append(el); setTimeout(() => el.remove(), 5000);
  }

  if (store('sideCollapsed') === '1') document.body.classList.add('side-collapsed');
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'menu-btn'; btn.title = 'إظهار القائمة أو إخفاؤها';
  btn.setAttribute('aria-label', btn.title); btn.innerHTML = svg('menu'); btn.onclick = toggle;
  document.querySelector('.topbar')?.prepend(btn);
  (document.querySelector('.topbar-actions') || document.querySelector('.topbar'))?.append(themeTop);
  render();

  window.SideNav = {
    render, greeting, account: openAccount,
    badge(n) { count = n || 0; document.querySelectorAll('.nb').forEach((el) => { el.textContent = count > 99 ? '99+' : count; el.classList.toggle('hidden', !count); }); },
    section(name) { tabs.querySelectorAll('[data-tab]').forEach((a) => a.classList.toggle('on', a.dataset.tab === name)); },
    // عدد التنبيهات غير المقروءة بجانب «التنبيهات»
    async refreshBadge(db) {
      const c = roleInfo();
      if (!c.role || !can({ perm: 'alerts' }, c)) return;
      try {
        const st = await db.from('user_alert_state').select('seen_at').maybeSingle();
        let q = db.from('alerts').select('id', { count: 'exact', head: true });
        if (st.data?.seen_at) q = q.gt('created_at', st.data.seen_at);
        const { count: n, error } = await q;
        if (!error) window.SideNav.badge(n);
      } catch (_) { /* بدون شبكة */ }
    }
  };

  // المربعات العلوية تعمل كفلاتر: ضغطة تعرض مجموعتها، وضغطة ثانية تلغيها
  const f = document.getElementById('fStatus');
  if (f) {
    const tiles = [...document.querySelectorAll('.stat[data-f]')];
    const mark = () => tiles.forEach((t) => t.setAttribute('aria-pressed', String(!!f.value && t.dataset.f === f.value)));
    tiles.forEach((t) => { t.onclick = () => { f.value = f.value === t.dataset.f ? '' : t.dataset.f; f.dispatchEvent(new Event('input')); }; });
    f.addEventListener('input', mark); mark();
  }
})();
