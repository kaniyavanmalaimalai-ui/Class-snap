const URL_ = 'https://lelylojvmefbeirvpycc.supabase.co';
const KEY = 'sb_publishable_vIT0m9lhutxkZ7hooXDP-A_eYp4_Yaa'; // publishable: safe in frontend, RLS protects data
const db = supabase.createClient(URL_, KEY);
const $ = (s) => document.querySelector(s);
// an email typed in the username box becomes the part before @
const toUsername = (v) => v.trim().toLowerCase().split('@')[0].replace(/[^a-z0-9_]/g, '').slice(0, 20);
const email = (u) => `${u.trim().toLowerCase()}@users.classsnap.app`;
let me = null, shared = null, signup = false, sortBy = 'position', unlockedUntil = 0;

// ---------- helpers ----------
const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter(Boolean));
  return el;
};
const ms = (name) => h('span', { className: 'ms', textContent: name, ariaHidden: 'true' });
const iconBtn = (name, label, fn, cls = '') => h('button', {
  className: `icon ${cls}`, ariaLabel: label, title: label,
  onclick: (e) => { e.stopPropagation(); run(fn)(); },
}, ms(name));
let timer;
const toastEl = $('#toast'); // kept here: it moves into dialogs, which get re-rendered
const toast = (msg, ms_ = 4000) => {
  const t = toastEl;
  t.textContent = msg; t.hidden = false;
  (document.querySelector('dialog[open]') || document.body).append(t);
  clearTimeout(timer); timer = setTimeout(() => (t.hidden = true), ms_);
};
const must = ({ data, error }) => { if (error) throw error; return data; };
const run = (fn) => async (e) => {
  e?.preventDefault?.();
  try { await fn(e); } catch (err) { toast(err.message || 'Something went wrong'); }
};
const ago = (iso) => {
  if (!iso) return 'Not opened yet';
  const m = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'Opened just now';
  if (m < 60) return `Opened ${m} min ago`;
  if (m < 1440) return `Opened ${Math.floor(m / 60)} h ago`;
  return `Opened ${new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
};
const ask = (text, type = 'text', value = '') => new Promise((done) => {
  const d = $('#ask'), i = $('#askInput');
  $('#askText').textContent = text;
  i.type = type; i.value = value; d.returnValue = '';
  d.onclose = () => done(d.returnValue === 'ok' ? i.value.trim() : null);
  d.showModal();
});
// Master Password unlocks edits for 5 minutes
const unlock = async () => {
  if (Date.now() < unlockedUntil) return true;
  const password = await ask('Master Password', 'password');
  if (!password) return false;
  const { error } = await db.auth.signInWithPassword({ email: email(me.username), password });
  if (error) { toast('Wrong Master Password'); return false; }
  unlockedUntil = Date.now() + 5 * 60000;
  return true;
};
const sheet = (...kids) => { const s = $('#sheet'); s.replaceChildren(...kids); s.showModal(); };
$('#sheet').onclick = (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); };
const menu = (items) => sheet(...items.map(([icon, label, fn]) => h('button', {
  className: 'item', onclick: () => { $('#sheet').close(); run(fn)(); },
}, ms(icon), label)));

const cache = new Map();
async function sign(paths) {
  const need = paths.filter((p) => !(cache.get(p)?.until > Date.now()));
  for (let i = 0; i < need.length; i += 100) {
    for (const s of must(await db.storage.from('notes').createSignedUrls(need.slice(i, i + 100), 3600))) {
      cache.set(s.path, { url: s.signedUrl, until: Date.now() + 50 * 60000 });
    }
  }
  return (p) => cache.get(p)?.url;
}
async function callFn(name, body) {
  const res = await fetch(`${URL_}/functions/v1/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ---------- data: own notes, or a friend's (read-only) ----------
const byPosition = (a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at);
const DOC = 'id,subject_id,title,starred,last_opened_at,position,created_at,pages(id,path,position,created_at)';
const fix = (docs) => docs.map((d) => ({ ...d, pages: [...d.pages].sort(byPosition) }));

const getSubjects = async () => shared ? shared.subjects
  : must(await db.from('subjects').select('id,name').order('name'));
async function getDocs(filter = {}) {
  if (shared) return shared.docs.filter((d) => Object.entries(filter).every(([k, v]) => d[k] === v));
  return fix(must(await db.from('docs').select(DOC).match(filter)));
}
const urlsFor = async (pages) => shared ? (p) => shared.urls.get(p) : sign(pages.map((p) => p.path));
const sorted = (docs) => [...docs].sort({
  position: byPosition,
  title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }),
  newest: (a, b) => b.created_at.localeCompare(a.created_at),
  opened: (a, b) => (b.last_opened_at || '').localeCompare(a.last_opened_at || ''),
}[sortBy]);

// ---------- navigation ----------
const route = () => location.hash.slice(1).split('/');
const go = (hash) => { if (location.hash.slice(1) === hash.slice(1)) refresh(); else location.hash = hash; };
let turn = 0;
const refresh = run(async () => {
  if (!me && !shared) return showAuth();
  const mine = ++turn;
  const [view, id] = route();
  const screen = view === 's' ? await subjectView(id) : view === 'd' ? await docView(id) : await homeView();
  if (mine !== turn) return; // a newer navigation won
  if (!screen) return go('#');
  $('#auth').hidden = true; $('#app').hidden = false;
  $('#title').textContent = screen.title;
  $('#actions').replaceChildren(...(screen.actions || []));
  $('#content').replaceChildren(...screen.body.filter(Boolean));
  $('#back').hidden = !view && !shared;
  $('#fab').hidden = !!shared;
  $('#fab').onclick = screen.add || null;
  screen.after?.();
});
addEventListener('hashchange', () => { $('#sheet').close(); $('#viewer').close(); refresh(); });
function showAuth() { $('#app').hidden = true; $('#auth').hidden = false; }

const empty = (text) => h('p', { className: 'muted', textContent: text });
const grid = (kids) => h('div', { className: 'grid' }, ...kids);

async function docTiles(docs, draggable) {
  const url = await urlsFor(docs.flatMap((d) => d.pages.slice(0, 1)));
  return docs.map((d) => {
    const first = d.pages[0];
    const thumb = first ? h('img', { className: 'thumb', src: url(first.path), loading: 'lazy', alt: '', draggable: false })
      : h('div', { className: 'thumb' }, ms('note_add'));
    const tile = h('div', { className: 'tile', onclick: () => go(`#d/${d.id}`) },
      h('div', { className: 'head' }, ms('picture_as_pdf'), h('span', { className: 'name', textContent: d.title }),
        !shared && iconBtn('star', 'Star', async () => {
          must(await db.from('docs').update({ starred: !d.starred }).eq('id', d.id));
          refresh();
        }, d.starred ? 'on' : ''),
        !shared && draggable && iconBtn('more_vert', 'Options', () => docMenu(d))),
      thumb,
      h('small', { textContent: `${d.pages.length} page${d.pages.length === 1 ? '' : 's'} · ${ago(d.last_opened_at)}` }));
    tile.dataset.id = d.id;
    return tile;
  });
}

function sortable(el, table) {
  Sortable.create(el, {
    delay: 250, delayOnTouchOnly: true, animation: 150,
    onEnd: run(async () => saveOrder(table, [...el.children].map((c) => c.dataset.id))),
  });
}
async function saveOrder(table, ids) {
  const results = await Promise.all(ids.map((id, position) => db.from(table).update({ position }).eq('id', id)));
  results.forEach(must);
  refresh();
}

async function homeView() {
  const [subjects, docs] = await Promise.all([getSubjects(), getDocs()]);
  const starred = docs.filter((d) => d.starred);
  const recent = docs.filter((d) => d.last_opened_at)
    .sort((a, b) => b.last_opened_at.localeCompare(a.last_opened_at)).slice(0, 4);
  const folders = subjects.map((s) => h('div', { className: 'tile folder', onclick: () => go(`#s/${s.id}`) },
    ms('folder'), h('span', { textContent: s.name })));
  return {
    title: shared ? `${shared.profile.name} (view only)` : `${me.name} · ${me.class}`,
    actions: shared ? [] : [
      iconBtn('key', 'Peek Code', setPeekCode),
      iconBtn('visibility', 'Another Notes', openPeek),
      iconBtn('logout', 'Logout', logout),
    ],
    body: [
      starred.length && h('h3', { textContent: 'Starred' }),
      starred.length && grid(await docTiles(starred)),
      recent.length && h('h3', { textContent: 'Last opened' }),
      recent.length && grid(await docTiles(recent)),
      h('h3', { textContent: 'Subjects' }),
      folders.length ? grid(folders) : empty(shared ? 'Nothing here yet.' : 'Tap + to add your first subject.'),
    ],
    add: run(async () => {
      const name = await ask('New subject (name or number)');
      if (!name) return;
      const s = must(await db.from('subjects').insert({ name }).select('id').single());
      go(`#s/${s.id}`);
    }),
  };
}

async function subjectView(id) {
  const subject = (await getSubjects()).find((s) => s.id === id);
  if (!subject) return null;
  const docs = sorted(await getDocs({ subject_id: id }));
  const select = h('select', { ariaLabel: 'Sort by', onchange: (e) => { sortBy = e.target.value; refresh(); } },
    ...[['position', 'My order'], ['title', 'Name'], ['newest', 'Newest'], ['opened', 'Last opened']]
      .map(([value, textContent]) => h('option', { value, textContent, selected: value === sortBy })));
  const list = grid(await docTiles(docs, true));
  return {
    title: subject.name,
    actions: shared ? [] : [iconBtn('more_vert', 'Subject options', () => subjectMenu(subject))],
    body: [h('div', { className: 'tools' }, ms('sort'), select), h('h3'), docs.length ? list : empty(shared ? 'Nothing here yet.' : 'Tap + to create or attach.')],
    add: () => addMenu({ subject }),
    after: () => { if (!shared && sortBy === 'position') sortable(list, 'docs'); },
  };
}

async function docView(id) {
  const [doc] = await getDocs({ id });
  if (!doc) return null;
  if (!shared) db.from('docs').update({ last_opened_at: new Date().toISOString() }).eq('id', id).then();
  const url = await urlsFor(doc.pages);
  const ids = doc.pages.map((p) => p.id);
  const swap = (i, j) => { const next = [...ids]; [next[i], next[j]] = [next[j], next[i]]; return saveOrder('pages', next); };
  const list = grid(doc.pages.map((p, i) => {
    const tile = h('div', { className: 'tile page' },
      h('img', { className: 'thumb', src: url(p.path), loading: 'lazy', alt: `Page ${i + 1}`, draggable: false, onclick: () => view(doc.pages.map((x) => url(x.path)), i) }),
      shared ? h('small', { textContent: `Page ${i + 1}` }) : h('div', { className: 'move' },
        iconBtn('chevron_left', 'Move earlier', () => i > 0 && swap(i, i - 1)),
        h('small', { textContent: i + 1 }),
        iconBtn('chevron_right', 'Move later', () => i < ids.length - 1 && swap(i, i + 1)),
        iconBtn('delete', 'Remove page', async () => {
          if (!(await unlock())) return;
          must(await db.storage.from('notes').remove([p.path]));
          must(await db.from('pages').delete().eq('id', p.id));
          refresh();
        })));
    tile.dataset.id = p.id;
    return tile;
  }));
  return {
    title: doc.title,
    actions: [iconBtn('download', 'Download PDF', () => makePdf(doc.pages.map((p) => url(p.path)), doc.title))],
    body: [doc.pages.length ? list : empty('No pages. Tap + to add.')],
    add: () => addMenu({ doc }),
    after: () => { if (!shared) sortable(list, 'pages'); },
  };
}

// ---------- menus ----------
function addMenu(target) {
  menu([
    ['edit_note', 'Create (type)', () => createTyped(target)],
    ['attach_file', 'Attach photo or PDF', () => pick(target)],
  ]);
}
const removeFiles = async (pages) => {
  if (pages.length) must(await db.storage.from('notes').remove(pages.map((p) => p.path)));
};
function docMenu(d) {
  menu([
    ['edit', 'Rename', async () => {
      if (!(await unlock())) return;
      const title = await ask('New name', 'text', d.title);
      if (!title) return;
      must(await db.from('docs').update({ title: title.slice(0, 80) }).eq('id', d.id));
      refresh();
    }],
    ['delete', 'Delete', async () => {
      if (!(await unlock()) || (await ask(`Type YES to delete "${d.title}"`)) !== 'YES') return;
      await removeFiles(d.pages);
      must(await db.from('docs').delete().eq('id', d.id));
      refresh();
    }],
  ]);
}
function subjectMenu(s) {
  menu([
    ['edit', 'Rename subject', async () => {
      if (!(await unlock())) return;
      const name = await ask('New name', 'text', s.name);
      if (!name) return;
      must(await db.from('subjects').update({ name }).eq('id', s.id));
      refresh();
    }],
    ['delete', 'Delete subject', async () => {
      if (!(await unlock()) || (await ask(`Type YES to delete "${s.name}" and everything in it`)) !== 'YES') return;
      await removeFiles((await getDocs({ subject_id: s.id })).flatMap((d) => d.pages));
      must(await db.from('subjects').delete().eq('id', s.id));
      go('#');
    }],
  ]);
}

// ---------- create & attach ----------
const toJpeg = (canvas) => new Promise((ok, no) =>
  canvas.toBlob((b) => (b ? ok(b) : no(new Error('Could not make the page'))), 'image/jpeg', 0.75));

async function photoPage(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return toJpeg(c);
}

// Typed text is auto-sized to fill one A4 page; very long text spills to more pages
function textPages(text) {
  const W = 1240, H = 1754, M = 90;
  const c = h('canvas', { width: W, height: H });
  const x = c.getContext('2d');
  const graphemes = (s) => Intl.Segmenter ? [...new Intl.Segmenter().segment(s)].map((g) => g.segment) : [...s];
  const wrap = (size) => {
    x.font = `${size}px system-ui, sans-serif`;
    const fits = (s) => x.measureText(s).width <= W - 2 * M;
    return text.split('\n').flatMap((para) => {
      const lines = [''];
      for (const word of para.split(' ')) {
        const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
        if (fits(joined)) lines[lines.length - 1] = joined;
        else if (fits(word)) lines.push(word);
        else for (const g of graphemes(`${lines.at(-1) ? ' ' : ''}${word}`)) {
          if (fits(lines.at(-1) + g)) lines[lines.length - 1] += g; else lines.push(g);
        }
      }
      return lines;
    });
  };
  let size = 150, lines = wrap(size);
  while (size > 32 && lines.length * size * 1.45 > H - 2 * M) lines = wrap((size -= 4));
  const perPage = Math.floor((H - 2 * M) / (size * 1.45));
  const pages = [];
  for (let i = 0; i < lines.length; i += perPage) {
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#111'; x.font = `${size}px system-ui, sans-serif`; x.textBaseline = 'top';
    lines.slice(i, i + perPage).forEach((line, n) => x.fillText(line, M, M + n * size * 1.45));
    pages.push(toJpeg(c)); // toBlob snapshots the canvas at call time
  }
  return Promise.all(pages);
}

async function pdfPages(file) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  if (pdf.numPages > 60) throw new Error('PDF limit is 60 pages');
  const out = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    toast(`Reading PDF page ${n}/${pdf.numPages}...`);
    const page = await pdf.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 1600 / Math.max(base.width, base.height) });
    const c = h('canvas', { width: Math.round(viewport.width), height: Math.round(viewport.height) });
    await page.render({ canvasContext: c.getContext('2d'), viewport }).promise;
    out.push(await toJpeg(c));
  }
  return out;
}

// target = { doc } to add pages, or { subject } to make a new file
async function save({ doc, subject }, title, blobs) {
  const uid = (await db.auth.getUser()).data.user.id;
  let docId = doc?.id, start = doc ? Math.max(-1, ...doc.pages.map((p) => p.position)) + 1 : 0;
  if (!docId) {
    const position = (await getDocs({ subject_id: subject.id })).length;
    docId = must(await db.from('docs').insert({ subject_id: subject.id, title: title.slice(0, 80), position }).select('id').single()).id;
  }
  for (const [i, blob] of blobs.entries()) {
    toast(`Saving page ${i + 1}/${blobs.length}...`);
    const path = `${uid}/${crypto.randomUUID()}.jpg`;
    must(await db.storage.from('notes').upload(path, blob, { contentType: 'image/jpeg' }));
    const { error } = await db.from('pages').insert({ doc_id: docId, position: start + i, path });
    if (error) { await db.storage.from('notes').remove([path]); throw error; }
  }
  toast('Saved');
  go(`#d/${docId}`);
}

const defaultTitle = () => new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

function createTyped(target) {
  const title = h('input', { placeholder: 'Name', value: defaultTitle(), maxLength: 80, hidden: !!target.doc });
  const body = h('textarea', { placeholder: 'Type here...', rows: 10, required: true, maxLength: 8000 });
  const button = h('button', { className: 'btn', textContent: 'Save' });
  sheet(h('form', {
    onsubmit: run(async () => {
      button.disabled = true;
      try {
        await save(target, title.value.trim() || defaultTitle(), await textPages(body.value));
        $('#sheet').close();
      } finally { button.disabled = false; }
    }),
  }, title, body, button));
  body.focus();
}

function pick(target) {
  const input = $('#picker');
  input.value = '';
  input.onchange = run(async () => {
    const files = [...input.files];
    if (!files.length) return;
    let title = defaultTitle();
    if (!target.doc) {
      title = files[0].type === 'application/pdf' ? files[0].name.replace(/\.pdf$/i, '') : title;
      title = await ask('File name', 'text', title);
      if (!title) return;
    }
    const blobs = [];
    for (const f of files) {
      if (f.type === 'application/pdf') blobs.push(...(await pdfPages(f)));
      else blobs.push(await photoPage(f));
    }
    try { await save(target, title, blobs); } catch (err) { refresh(); throw err; }
  });
  input.click();
}

// ---------- view & download ----------
function view(urls, start) {
  const slides = $('#slides');
  slides.replaceChildren(...urls.map((src) => h('div', {}, h('img', { src, loading: 'lazy', alt: '' }))));
  $('#viewer').showModal();
  const count = () => ($('#count').textContent = `${Math.round(slides.scrollLeft / slides.clientWidth) + 1} / ${urls.length}`);
  slides.onscroll = count;
  slides.scrollLeft = start * slides.clientWidth;
  count();
}
$('#closeViewer').onclick = () => $('#viewer').close();

async function makePdf(urls, name) {
  if (!urls.length) return toast('No pages yet');
  toast('Making PDF...');
  const pdf = new jspdf.jsPDF({ unit: 'mm', format: 'a4' });
  for (const [i, url] of urls.entries()) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Link expired, reload and try again');
    const data = new Uint8Array(await res.arrayBuffer());
    const { width, height } = pdf.getImageProperties(data);
    const k = Math.min(210 / width, 297 / height);
    if (i) pdf.addPage();
    pdf.addImage(data, 'JPEG', (210 - width * k) / 2, (297 - height * k) / 2, width * k, height * k);
  }
  pdf.save(`${name.replace(/[\\/:*?"<>|]/g, '-')}.pdf`);
}

// ---------- auth & peek ----------
async function openHome() {
  me = must(await db.from('profiles').select('username,name,class').single());
  go('#');
}
async function logout() {
  await db.auth.signOut();
  me = null; unlockedUntil = 0; cache.clear();
  history.replaceState(null, '', '#');
  $('#content').replaceChildren(); showAuth();
}
$('#toggle').onclick = () => {
  signup = !signup;
  $('#signupFields').hidden = !signup;
  $('#authBtn').textContent = signup ? 'Create account' : 'Login';
  $('#toggle').textContent = signup ? 'Have an account? Login' : 'New here? Create account';
};
$('#authForm').onsubmit = run(async (e) => {
  const form = e.target, f = Object.fromEntries(new FormData(form));
  $('#authBtn').disabled = true;
  try {
    const typed = f.username.trim().toLowerCase();
    f.username = toUsername(typed);
    if (f.username.length < 3) throw new Error('Username needs 3+ letters or numbers');
    if (signup) await callFn('signup', f);
    const { error } = await db.auth.signInWithPassword({ email: email(f.username), password: f.password });
    if (error) throw new Error('Wrong username or password');
    form.reset();
    await openHome();
    if (typed !== f.username) toast(`Your username: ${f.username}`, 8000);
  } finally { $('#authBtn').disabled = false; }
});
async function setPeekCode() {
  if (!(await unlock())) return;
  const code = await ask('New Peek Code (6+ characters). Leave empty to turn off.', 'password');
  if (code === null) return;
  must(await db.rpc('set_peek_code', { code }));
  toast(code ? 'Peek Code saved' : 'Peek turned off');
}
function openPeek() {
  const username = h('input', { placeholder: "Friend's username", required: true, autocapitalize: 'none' });
  const code = h('input', { placeholder: 'Peek Code', type: 'password', required: true, autocomplete: 'off' });
  sheet(h('form', {
    onsubmit: run(async () => {
      const data = await callFn('peek', { username: username.value, code: code.value });
      shared = {
        profile: data.profile, subjects: data.subjects,
        docs: fix(data.docs.map((d) => ({ ...d, pages: data.pages.filter((p) => p.doc_id === d.id) }))),
        urls: new Map(data.pages.map((p) => [p.path, p.url])),
      };
      $('#sheet').close();
      go('#');
    }),
  }, h('h3', { textContent: 'Another Notes (view only)' }), username, code, h('button', { className: 'btn', textContent: 'View notes' })));
}
$('#peekOpen').onclick = openPeek;
$('#back').onclick = () => {
  const [view_, id] = route();
  if (view_ === 'd') return run(async () => {
    const [d] = await getDocs({ id });
    go(d ? `#s/${d.subject_id}` : '#');
  })();
  if (view_ === 's') return go('#');
  shared = null;
  go('#');
};

run(async () => {
  history.replaceState(null, '', '#');
  if ((await db.auth.getSession()).data.session) await openHome(); else showAuth();
})();
