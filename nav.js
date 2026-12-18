'use strict';
// شريط تنقّل مشترك بين صفحات النظام: ينقلك لأي صفحة مباشرة دون العودة للرئيسية.
// يخفي الصفحات التي لا صلاحية لك عليها (اعتماداً على الصلاحيات المخزّنة من الصفحة الرئيسية)، والحماية الفعلية في قاعدة البيانات.
(function () {
  const PAGES = [
    { href: 'index.html', label: '🏠 الرئيسية' },
    { href: 'alerts.html', label: '🔔 التنبيهات', perm: 'alerts' },
    { href: 'routers.html', label: '📡 الراوترات', perm: 'routers' },
    { href: 'hotspot.html', label: '📶 الهوتسبوت', perm: 'hotspot' },
    { href: 'pppoe.html', label: '🌐 PPPoE', perm: 'pppoe' },
    { href: 'tasks.html', label: '✅ المهام', perm: 'tasks' }
  ];
  const DEF = { routers: 'edit', hotspot: 'view', pppoe: 'edit', tasks: 'own', alerts: 'view' };
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem('networkSalesRole_v1') || '{}') || {}; } catch (_) { /* بدون تخزين */ }
  const isOwner = cache.role === 'owner';
  const allowed = (p) => !p.perm || isOwner || (cache.perms?.[p.perm] ?? DEF[p.perm]) !== 'none';
  const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  const css = document.createElement('style');
  css.textContent = `#topnav{position:sticky;top:0;z-index:50;display:flex;gap:6px;overflow-x:auto;padding:8px 10px;margin:-8px -8px 12px;background:var(--bg,#070c16);border-bottom:1px solid var(--line,#1e293b);scrollbar-width:none}
#topnav::-webkit-scrollbar{display:none}
#topnav a{flex:0 0 auto;padding:8px 14px;border-radius:999px;border:1px solid var(--line,#1e293b);background:var(--panel,#0f172a);color:var(--tx,#e2e8f0);text-decoration:none;font-size:.85rem;white-space:nowrap}
#topnav a.on{background:var(--acc,#38bdf8);color:#04111d;border-color:transparent;font-weight:700}`;
  document.head.appendChild(css);

  const nav = document.createElement('nav');
  nav.id = 'topnav';
  nav.setAttribute('aria-label', 'التنقل بين الصفحات');
  nav.innerHTML = PAGES.filter(allowed).map((p) => `<a href="${p.href}"${p.href === here ? ' class="on" aria-current="page"' : ''}>${p.label}</a>`).join('');
  const host = document.querySelector('.wrap') || document.body;
  host.insertBefore(nav, host.firstChild);
  const on = nav.querySelector('a.on');
  if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'center', block: 'nearest' });
})();
