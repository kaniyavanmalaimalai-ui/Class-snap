const URL_ = 'https://lelylojvmefbeirvpycc.supabase.co';
const KEY = 'sb_publishable_vIT0m9lhutxkZ7hooXDP-A_eYp4_Yaa'; // publishable: safe in frontend, RLS protects data
const db = supabase.createClient(URL_, KEY);
const $ = (s) => document.querySelector(s);
const email = (u) => `${u.trim().toLowerCase()}@users.classsnap.app`;
const today = () => new Date().toLocaleDateString('en-CA');
let me, subjects = [], current, signup = false;

const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids);
  return el;
};
const show = (id) => ['auth', 'home', 'peek'].forEach((v) => ($('#' + v).hidden = v !== id));
let timer;
const toast = (msg) => {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(timer); timer = setTimeout(() => (t.hidden = true), 4000);
};
const must = ({ data, error }) => { if (error) throw error; return data; };
const run = (fn) => async (e) => {
  e?.preventDefault();
  try { await fn(e); } catch (err) { toast(err.message || 'Something went wrong'); }
};
const ask = (text, type = 'text', value = '') => new Promise((done) => {
  const d = $('#ask'), i = $('#askInput');
  $('#askText').textContent = text;
  i.type = type; i.value = value; d.returnValue = '';
  d.onclose = () => done(d.returnValue === 'ok' ? i.value.trim() : null);
  d.showModal();
});
const confirmOwner = async (action) => {
  const password = await ask(`Master Password to ${action}`, 'password');
  if (!password) return false;
  const { error } = await db.auth.signInWithPassword({ email: email(me.username), password });
  if (error) toast('Wrong Master Password');
  return !error;
};

async function callFn(name, body) {
  const res = await fetch(`${URL_}/functions/v1/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ---------- auth ----------
$('#toggle').onclick = () => {
  signup = !signup;
  $('#signupFields').hidden = !signup;
  $('#authBtn').textContent = signup ? 'Create account' : 'Login';
  $('#toggle').textContent = signup ? 'Have an account? Login' : 'New here? Create account';
};
$('#authForm').onsubmit = run(async (e) => {
  const f = Object.fromEntries(new FormData(e.target));
  $('#authBtn').disabled = true;
  try {
    if (signup) await callFn('signup', f);
    const { error } = await db.auth.signInWithPassword({ email: email(f.username), password: f.password });
    if (error) throw new Error('Wrong username or password');
    e.target.reset();
    await openHome();
  } finally { $('#authBtn').disabled = false; }
});
$('#logout').onclick = run(async () => {
  await db.auth.signOut();
  me = current = null; subjects = [];
  $('#notes').replaceChildren(); show('auth');
});

async function openHome() {
  me = must(await db.from('profiles').select('username,name,class').single());
  $('#who').textContent = `${me.name} · ${me.class}`;
  $('#date').value = today();
  show('home');
  await loadSubjects();
}

// ---------- subjects ----------
async function loadSubjects() {
  subjects = must(await db.from('subjects').select('id,name').order('name'));
  current = subjects.find((s) => s.id === current?.id) || subjects[0];
  $('#subjects').replaceChildren(...subjects.map((s) => h('button', {
    textContent: s.name,
    className: s.id === current.id ? 'on' : '',
    onclick: run(async () => { current = s; await loadSubjects(); }),
  })));
  $('#work').hidden = !current;
  await loadNotes();
}
$('#addSubject').onclick = run(async () => {
  const name = await ask('Subject name (Maths, Science...)');
  if (!name) return;
  current = must(await db.from('subjects').insert({ name }).select('id,name').single());
  await loadSubjects();
});
$('#renameSubject').onclick = run(async () => {
  if (!(await confirmOwner('rename'))) return;
  const name = await ask('New name', 'text', current.name);
  if (!name) return;
  must(await db.from('subjects').update({ name }).eq('id', current.id));
  await loadSubjects();
});
$('#delSubject').onclick = run(async () => {
  if (!(await confirmOwner(`DELETE "${current.name}" and all its pages`))) return;
  const rows = must(await db.from('pages').select('path').eq('subject_id', current.id));
  if (rows.length) must(await db.storage.from('notes').remove(rows.map((r) => r.path)));
  must(await db.from('subjects').delete().eq('id', current.id));
  current = null;
  await loadSubjects();
});

// ---------- notes ----------
async function getPages(subjectId) {
  const rows = must(await db.from('pages').select('id,path,note_date').eq('subject_id', subjectId)
    .order('note_date', { ascending: false }).order('created_at'));
  if (!rows.length) return [];
  const signed = must(await db.storage.from('notes').createSignedUrls(rows.map((r) => r.path), 3600));
  const urls = new Map(signed.map((s) => [s.path, s.signedUrl]));
  return rows.map((r) => ({ ...r, url: urls.get(r.path) }));
}

function render(box, pages, title, onDelete) {
  const days = Map.groupBy ? Map.groupBy(pages, (p) => p.note_date)
    : pages.reduce((m, p) => m.set(p.note_date, [...(m.get(p.note_date) || []), p]), new Map());
  box.replaceChildren(...[...days].map(([date, list]) => h('div', { className: 'card' },
    h('div', { className: 'row' }, h('strong', { textContent: date }),
      h('button', { className: 'ghost', textContent: '⬇ PDF', onclick: run(() => makePdf(list, `${title}-${date}`)) })),
    h('div', { className: 'grid' }, ...list.map((p) => h('div', { className: 'page' },
      h('a', { href: p.url, target: '_blank', rel: 'noopener' }, h('img', { src: p.url, loading: 'lazy', alt: `${title} ${date}` })),
      ...(onDelete ? [h('button', { textContent: '✕', ariaLabel: 'Delete page', onclick: run(() => onDelete(p)) })] : []),
    ))),
  )));
  if (!pages.length) box.append(h('p', { className: 'muted', textContent: 'No pages yet.' }));
}

async function loadNotes() {
  if (!current) return $('#notes').replaceChildren();
  const subject = current;
  const pages = await getPages(subject.id);
  if (subject.id !== current?.id) return; // user switched tabs while loading
  render($('#notes'), pages, subject.name, async (p) => {
    if (!(await confirmOwner('delete this page'))) return;
    must(await db.storage.from('notes').remove([p.path]));
    must(await db.from('pages').delete().eq('id', p.id));
    await loadNotes();
  });
}

async function compress(file, max = 1600) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Could not read photo'))), 'image/jpeg', 0.7));
}
$('#photos').onchange = run(async (e) => {
  const files = [...e.target.files], subject = current, date = $('#date').value || today();
  e.target.value = '';
  const uid = (await db.auth.getUser()).data.user.id;
  try {
    for (const [i, file] of files.entries()) {
      toast(`Uploading ${i + 1}/${files.length}...`);
      const path = `${uid}/${crypto.randomUUID()}.jpg`;
      must(await db.storage.from('notes').upload(path, await compress(file), { contentType: 'image/jpeg' }));
      const { error } = await db.from('pages').insert({ subject_id: subject.id, note_date: date, path });
      if (error) { await db.storage.from('notes').remove([path]); throw error; }
    }
    toast('Saved ✅');
  } finally { await loadNotes(); }
});

async function makePdf(pages, name) {
  toast('Making PDF...');
  const pdf = new jspdf.jsPDF({ unit: 'mm', format: 'a4' });
  for (const [i, p] of pages.entries()) {
    const res = await fetch(p.url);
    if (!res.ok) throw new Error('Link expired, reload and try again');
    const data = new Uint8Array(await res.arrayBuffer());
    const { width, height } = pdf.getImageProperties(data);
    const k = Math.min(210 / width, 297 / height);
    if (i) pdf.addPage();
    pdf.addImage(data, 'JPEG', (210 - width * k) / 2, (297 - height * k) / 2, width * k, height * k);
  }
  pdf.save(`${name}.pdf`);
}
$('#pdfAll').onclick = run(async () => {
  const pages = await getPages(current.id);
  if (!pages.length) return toast('No pages yet');
  pages.sort((a, b) => a.note_date.localeCompare(b.note_date));
  await makePdf(pages, current.name);
});

// ---------- peek ----------
$('#peekSet').onclick = run(async () => {
  if (!(await confirmOwner('change Peek Code'))) return;
  const code = await ask('New Peek Code (6+ chars). Leave empty to turn off.', 'password');
  if (code === null) return;
  must(await db.rpc('set_peek_code', { code }));
  toast(code ? 'Peek Code saved ✅' : 'Peek turned off');
});
document.querySelectorAll('[data-view="peek"]').forEach((b) => (b.onclick = () => show('peek')));
$('#back').onclick = () => {
  $('#peekForm').reset(); $('#peekWho').textContent = ''; $('#peekNotes').replaceChildren();
  show(me ? 'home' : 'auth');
};
$('#peekForm').onsubmit = run(async (e) => {
  $('#peekNotes').replaceChildren(); $('#peekWho').textContent = '';
  const data = await callFn('peek', Object.fromEntries(new FormData(e.target)));
  $('#peekWho').textContent = `${data.profile.name} · ${data.profile.class} (view only)`;
  $('#peekNotes').replaceChildren(...data.subjects.map((s) => {
    const box = h('div');
    render(box, data.pages.filter((p) => p.subject_id === s.id), s.name);
    return h('div', {}, h('h3', { textContent: s.name }), box);
  }));
});

(run(async () => { if ((await db.auth.getSession()).data.session) await openHome(); }))();
