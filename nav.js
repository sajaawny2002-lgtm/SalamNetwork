'use strict';
// التنقل المشترك: قائمة جانبية واحدة لكل الصفحات، وشريط سفلي في الهاتف، والمظهر الفاتح/الداكن.
// يخفي ما لا صلاحية لك عليه (اعتماداً على الصلاحيات المخزّنة من الصفحة الرئيسية)، والحماية الفعلية في قاعدة البيانات.
(function () {
  const I = {
    home: '<path d="M4 19V10M10 19V5M16 19v-7M21 19H3"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>',
    router: '<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01M11 16.5h.01M17 13V9M13.5 6.5a5 5 0 0 1 7 0"/>',
    map: '<rect x="9" y="3" width="6" height="5" rx="1.2"/><rect x="2.5" y="16" width="6" height="5" rx="1.2"/><rect x="15.5" y="16" width="6" height="5" rx="1.2"/><path d="M12 8v4M5.5 16v-4h13v4"/>',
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
      { href: 'map.html', label: 'مخطط الشبكة', short: 'المخطط', icon: 'map', perm: 'routers' },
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
    side.innerHTML = `<a class="brand" href="index.html"><img src="icons/sn-192.png" alt="" /><span><svg class="wm" viewBox="0 0 233 54" role="img" aria-label="SalamNet"><path fill="currentColor" d="M19.14 46.61C28.46 46.61 34.14 42.12 34.14 34.83C34.14 29.14 30.56 25.81 22.49 24.11L18.86 23.33C14.21 22.31 12.33 21.02 12.33 18.68C12.33 15.91 15.05 13.98 18.91 13.98C22.97 13.98 25.64 16.19 25.92 19.77H33.23C33 12.15 27.59 7.56 18.88 7.56C10.28 7.56 4.51 12.18 4.51 19.06C4.51 24.47 8.14 27.95 15.63 29.57L19.62 30.44C24.42 31.48 26.4 32.9 26.4 35.34C26.4 38.28 23.53 40.19 19.19 40.19C14.34 40.19 11.42 37.75 11.32 33.58H3.78C3.78 41.81 9.44 46.61 19.14 46.61ZM45.83 46.46C49.94 46.46 52.25 44.83 53.67 42.22H53.77V46H61.09V27.82C61.09 22.08 56.87 18.63 49.53 18.63C42.17 18.63 37.8 22.13 37.47 27.67H44.51C44.69 25.61 46.51 24.19 49.31 24.19C52.05 24.19 53.7 25.56 53.7 27.54V27.72C53.7 29.45 51.97 29.67 47.07 30.16C41.49 30.66 36.61 32.39 36.61 38.43C36.61 43.79 40.47 46.46 45.83 46.46ZM47.91 41.25C45.4 41.25 43.77 40.13 43.77 38.23C43.77 36.1 45.8 35.11 48.37 34.73C50.78 34.35 52.89 33.99 53.75 33.51V36.2C53.75 39.09 51.52 41.25 47.91 41.25ZM72.92 8.17H65.43V46H72.92ZM85.47 46.46C89.58 46.46 91.89 44.83 93.32 42.22H93.42V46H100.73V27.82C100.73 22.08 96.51 18.63 89.18 18.63C81.81 18.63 77.45 22.13 77.12 27.67H84.15C84.33 25.61 86.15 24.19 88.95 24.19C91.69 24.19 93.34 25.56 93.34 27.54V27.72C93.34 29.45 91.61 29.67 86.71 30.16C81.13 30.66 76.25 32.39 76.25 38.43C76.25 43.79 80.11 46.46 85.47 46.46ZM87.55 41.25C85.04 41.25 83.41 40.13 83.41 38.23C83.41 36.1 85.44 35.11 88.01 34.73C90.42 34.35 92.53 33.99 93.39 33.51V36.2C93.39 39.09 91.16 41.25 87.55 41.25ZM105.07 46H112.56V30.18C112.56 26.73 114.7 24.8 117.36 24.8C119.98 24.8 121.81 26.6 121.81 29.39V46H129.02V29.85C129.02 26.86 130.82 24.8 133.71 24.8C136.28 24.8 138.26 26.37 138.26 29.6V46H145.72V28.23C145.72 22.08 141.89 18.63 136.74 18.63C132.85 18.63 129.55 20.58 128.15 23.86C127.04 20.58 124.02 18.63 120.41 18.63C117.01 18.63 113.88 20.38 112.29 24.01V19.19H105.07Z"/><path fill="#6ba3ff" d="M150.27 46H158.09V28.46C158.09 26.83 158.07 23.61 157.92 19.64C160.05 23.48 161.98 26.75 163.07 28.48L174.09 46H182.34V8.17H174.55V26.88C174.55 28.48 174.57 31.6 174.67 34.52C173.18 31.81 171.55 28.94 170.66 27.52L158.5 8.17H150.27ZM199.1 46.61C205.6 46.61 210.78 42.9 211.77 37.57H204.94C204.26 39.65 202.25 41 199.33 41C195.4 41 193.11 38.43 192.98 34.47H212.05V32.47C212.05 24.29 206.75 18.58 198.85 18.58C191.16 18.58 185.7 24.44 185.7 32.62C185.7 40.77 190.98 46.61 199.1 46.61ZM193.03 29.7C193.44 26.35 195.65 24.27 199 24.27C202.38 24.27 204.61 26.35 204.99 29.7ZM230.54 19.19H225.06V11.88H217.57V19.19H212.94V25.05H217.57V38.89C217.57 43.77 220.28 46 226.17 46H230.54V40.13H227.67C225.64 40.13 225.06 39.55 225.06 37.72V25.05H230.54Z"/></svg><small>إدارة الشبكة</small></span></a>`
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
