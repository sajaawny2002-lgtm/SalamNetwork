'use strict';
// حماية انتهاء الجلسة (JWT expired): تجديد الجلسة تلقائياً قبل فحص الصلاحيات، وإعادة أي طلب رُفض بسبب انتهاء التوكن مرة واحدة.
// تُحمَّل بعد مكتبة supabase وقبل سكربت الصفحة.
(function () {
  let client = null;
  let pending = null;
  const refresh = () => (pending ||= client.auth.refreshSession().finally(() => { pending = null; }));

  async function guardedFetch(input, init) {
    const res = await fetch(input, init);
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (res.status !== 401 || !/\/(rest|functions|storage)\/v1\//.test(url)) return res;
    let body = '';
    try { body = await res.clone().text(); } catch (_) { return res; }
    if (!/JWT expired|PGRST30[0-9]|invalid JWT/i.test(body)) return res;
    let out;
    try { out = await refresh(); } catch (_) { return res; }
    const token = out && out.data && out.data.session && out.data.session.access_token;
    if (!token) return res;
    const h = new Headers((init && init.headers) || (typeof input === 'object' ? input.headers : undefined));
    h.set('Authorization', 'Bearer ' + token);
    return fetch(input, Object.assign({}, init, { headers: h }));
  }

  window.makeDb = function (url, key) {
    if (!window.supabase) return null;
    client = window.supabase.createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      global: { fetch: guardedFetch },
    });
    return client;
  };

  // جلسة صالحة: تجدّد إن كانت منتهية أو ستنتهي خلال دقيقة؛ null إن لم تعد صالحة (فتظهر شاشة الدخول)
  window.ensureSession = async function (db) {
    const { data } = await db.auth.getSession();
    let s = data && data.session;
    if (!s) return null;
    const now = Math.floor(Date.now() / 1000);
    if (s.expires_at && s.expires_at - now < 60) {
      let r;
      try { r = await db.auth.refreshSession(); } catch (e) { r = { error: e }; }
      if (r.error || !r.data || !r.data.session) {
        // انقطاع الشبكة لا يعني انتهاء الجلسة: لا نُخرج المستخدم، نكمل بالجلسة الحالية
        if (r.error && (r.error.name === 'AuthRetryableFetchError' || /fetch|network/i.test(String(r.error.message || '')))) return s;
        await db.auth.signOut().catch(() => {});
        return null;
      }
      s = r.data.session;
    }
    return s;
  };
})();
