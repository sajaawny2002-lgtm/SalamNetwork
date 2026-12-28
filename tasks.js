'use strict';
const SUPABASE_URL = 'https://tyxtqffbkkrpxrwnxdtw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IxoQjEBELdRVYjtrETHX0Q_zOtKZ8B9';
const $ = (id) => document.getElementById(id);
const db = window.makeDb ? window.makeDb(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
let rows = [], editingId = null, filter = 'open', isOwner = false;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2600); }
function show(which, text) {
  $('msg').classList.toggle('hidden', which !== 'msg');
  $('login').classList.toggle('hidden', which !== 'login');
  $('main').classList.toggle('hidden', which !== 'main');
  $('addBtn').classList.toggle('hidden', which !== 'main');
  if (text) $('msg').textContent = text;
}
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtDate = (d) => new Date(d.length > 10 ? d : d + 'T00:00:00').toLocaleDateString('ar-EG-u-nu-latn', { year: 'numeric', month: 'short', day: 'numeric' });
const isLate = (t) => t.status !== 'done' && t.due_date && t.due_date < today();
const PRI = { high: 'عالية', normal: 'عادية', low: 'منخفضة' };
const STAT = { todo: 'بانتظار البدء', doing: 'قيد التنفيذ', done: 'منجزة' };

async function start() {
  if (!db) return show('msg', 'تعذر تحميل مكتبة Supabase، تحقق من الاتصال بالإنترنت.');
  const data = { session: await window.ensureSession(db) };
  if (!data.session) return show('login');
  let { data: role, error } = await db.from('user_roles').select('role, perms').eq('user_id', data.session.user.id).maybeSingle();
  if (error && /perms/.test(error.message)) ({ data: role, error } = await db.from('user_roles').select('role').eq('user_id', data.session.user.id).maybeSingle()); // قبل permissions.sql
  if (error) { AutoRefresh.retry(start); return show('msg', 'تعذر التحقق من الصلاحية: ' + error.message + ' (ستُعاد المحاولة تلقائياً)'); }
  if (!['owner', 'employee'].includes(role?.role)) return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  const lvl = role.role === 'owner' ? 'owner' : (role.perms?.tasks ?? 'own');
  if (lvl === 'none') return show('msg', 'ليس لديك صلاحية لهذه الصفحة.');
  isOwner = lvl === 'owner' || lvl === 'all'; // يرى كل المهام
  $('fWho').classList.toggle('hidden', !isOwner);
  await AutoRefresh.start({ db, show, load, source: null });
}

async function load() {
  const { data, error } = await db.from('tasks').select('*').order('created_at', { ascending: false });
  if (error) {
    const missing = /relation|does not exist|schema cache/i.test(error.message);
    throw new Error(missing ? 'جدول المهام غير موجود: شغّل ملف tasks.sql في Supabase أولاً.' : 'تعذر التحميل: ' + error.message);
  }
  rows = data;
  if (isOwner) {
    const cur = $('fWho').value;
    const emails = [...new Set(rows.map((r) => r.created_by_email).filter(Boolean))];
    $('fWho').innerHTML = '<option value="">كل الموظفين</option>' + emails.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    $('fWho').value = emails.includes(cur) ? cur : '';
  }
  render();
}

function render() {
  const q = $('q').value.trim().toLowerCase();
  const who = $('fWho').value;
  const scope = rows.filter((r) => !who || r.created_by_email === who);
  $('sTodo').textContent = scope.filter((r) => r.status === 'todo').length;
  $('sDoing').textContent = scope.filter((r) => r.status === 'doing').length;
  $('sDone').textContent = scope.filter((r) => r.status === 'done').length;
  $('sLate').textContent = scope.filter(isLate).length;

  const list = scope.filter((r) =>
    (filter === 'all' || (filter === 'open' ? r.status !== 'done' : r.status === filter)) &&
    (!q || [r.title, r.details, r.created_by_email].some((v) => String(v || '').toLowerCase().includes(q))));

  $('list').innerHTML = list.length ? list.map((r) => `
    <article class="card ${r.status === 'done' ? 'done' : ''} ${isLate(r) ? 'late' : ''}">
      <div class="row"><h3 class="${r.status === 'done' ? 'title-done' : ''}">${esc(r.title)}</h3><span class="badge ${esc(r.priority)}">${PRI[r.priority] || ''}</span></div>
      ${r.details ? `<div class="note">${esc(r.details)}</div>` : ''}
      <div class="row"><span>الحالة</span><span class="badge ${esc(r.status)}">${STAT[r.status] || ''}</span></div>
      ${r.due_date ? `<div class="row"><span>⏰ الموعد</span><span style="${isLate(r) ? 'color:var(--warn)' : ''}">${fmtDate(r.due_date)}${isLate(r) ? ' (متأخرة)' : ''}</span></div>` : ''}
      <div class="who">${isOwner ? '👤 ' + esc(r.created_by_email) + ' · ' : ''}أُضيفت ${fmtDate(r.created_at)}${r.done_at ? ' · أُنجزت ' + fmtDate(r.done_at) : ''}</div>
      <div class="acts">
        ${r.status === 'todo' ? `<button class="btn sm" data-act="doing" data-id="${esc(r.id)}">▶ بدء</button>` : ''}
        ${r.status !== 'done' ? `<button class="btn sm" data-act="done" data-id="${esc(r.id)}">✔ تم</button>` : `<button class="btn sm sec" data-act="todo" data-id="${esc(r.id)}">↺ إعادة فتح</button>`}
        <button class="btn sm sec" data-act="edit" data-id="${esc(r.id)}">تعديل</button>
        <button class="btn sm danger" data-act="del" data-id="${esc(r.id)}">حذف</button>
      </div></article>`).join('')
    : '<div class="empty" style="grid-column:1/-1">لا توجد مهام هنا. اضغط «مهمة جديدة» لإضافة مهمة.</div>';
}

function openForm(r) {
  editingId = r?.id || null;
  $('dTitle').textContent = r ? 'تعديل مهمة' : 'مهمة جديدة';
  $('fTitle').value = r?.title || '';
  $('fDetails').value = r?.details || '';
  $('fPri').value = r?.priority || 'normal';
  $('fDue').value = r?.due_date || '';
  $('fStat').value = r?.status || 'todo';
  $('dErr').textContent = '';
  $('dlg').showModal();
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rec = { title: $('fTitle').value.trim(), details: $('fDetails').value.trim(), priority: $('fPri').value,
    due_date: $('fDue').value || null, status: $('fStat').value };
  if (!rec.title) return ($('dErr').textContent = 'عنوان المهمة مطلوب');
  $('saveBtn').disabled = true;
  const res = editingId ? await db.from('tasks').update(rec).eq('id', editingId) : await db.from('tasks').insert(rec);
  $('saveBtn').disabled = false;
  if (res.error) return ($('dErr').textContent = 'تعذر الحفظ: ' + res.error.message);
  $('dlg').close();
  toast('تم الحفظ');
  await AutoRefresh.now();
});
$('cancelBtn').onclick = () => $('dlg').close();
$('addBtn').onclick = () => openForm(null);
$('q').addEventListener('input', render);
$('fWho').addEventListener('change', render);
$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
  render();
});

$('list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const r = rows.find((x) => x.id === b.dataset.id);
  if (!r) return;
  const act = b.dataset.act;
  if (act === 'edit') return openForm(r);
  let res;
  if (act === 'del') {
    if (!confirm('حذف هذه المهمة نهائياً؟\n' + r.title)) return;
    res = await db.from('tasks').delete().eq('id', r.id);
  } else {
    res = await db.from('tasks').update({ status: act }).eq('id', r.id);
  }
  if (res.error) return toast('تعذر التنفيذ: ' + res.error.message);
  toast(act === 'del' ? 'تم الحذف' : 'تم التحديث');
  await AutoRefresh.now();
});

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('lErr').textContent = '';
  const { error } = await db.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) return ($('lErr').textContent = 'بيانات الدخول غير صحيحة');
  show('msg', 'جارٍ التحميل…');
  start();
});

start();
