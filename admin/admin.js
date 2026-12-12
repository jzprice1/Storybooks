/* Storybooks admin: add recordings, publish them to GitHub, print stickers. */
(() => {
  'use strict';
  const SB = window.SB;
  const $ = (s, r = document) => r.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
    return n;
  }
  const btn = (label, onclick, cls = '') => el('button', { type: 'button', class: ('act ' + cls).trim(), onclick, text: label });

  /* ---------------------------------------------------------------- config */
  const KEY = 'storybooks-admin-v1';
  const MAX_BYTES = 60 * 1024 * 1024;

  function guessFromLocation() {
    const out = {};
    if (/\.github\.io$/.test(location.hostname)) {
      out.owner = location.hostname.split('.')[0];
      const seg = location.pathname.split('/')[1];
      out.repo = seg && seg !== 'admin' ? seg : location.hostname;
    }
    return out;
  }
  function loadCfg() {
    const cfg = Object.assign(
      { owner: 'jzprice1', repo: 'storybooks', branch: 'main', token: '', siteUrl: '', lastReader: '' },
      guessFromLocation());
    try { Object.assign(cfg, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* ignore */ }
    return cfg;
  }

  const state = { cfg: loadCfg(), manifest: SB.emptyManifest(), queue: [], busy: false, selected: new Set() };
  const saveCfg = () => { try { localStorage.setItem(KEY, JSON.stringify(state.cfg)); } catch (e) { /* ignore */ } };
  const gh = () => new SB.GitHub({
    owner: state.cfg.owner.trim(), repo: state.cfg.repo.trim(),
    branch: (state.cfg.branch || 'main').trim(), token: state.cfg.token.trim()
  });

  function autoSite() {
    if (location.protocol === 'file:') return '';
    return location.origin + location.pathname.replace(/\/admin(\/.*)?$/, '');
  }
  const siteBase = () => SB.normalizeBase(state.cfg.siteUrl || autoSite());

  /* ----------------------------------------------------------------- misc UI */
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }
  const openDlg = (d) => (d.showModal ? d.showModal() : d.setAttribute('open', ''));
  const closeDlg = (d) => (d.close ? d.close() : d.removeAttribute('open'));

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      const t = el('textarea'); t.value = text; document.body.append(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { /* ignore */ }
      t.remove(); return ok;
    }
  }
  function download(blob, name) {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const fileToBase64 = (file) => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => { const s = String(fr.result); res(s.slice(s.indexOf(',') + 1)); };
    fr.onerror = () => rej(fr.error || new Error('Could not read ' + file.name));
    fr.readAsDataURL(file);
  });

  function setBusy(b) { state.busy = b; document.body.classList.toggle('busy', b); }

  function startStatus(title) {
    const box = $('#status');
    box.hidden = false;
    const step = el('p', { class: 'step', text: 'Starting…' });
    const body = el('div', { class: 'result' });
    box.replaceChildren(el('h2', { text: title }), step, body);
    if (box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return {
      step: (m) => { step.textContent = m; },
      done: (...nodes) => { step.hidden = true; body.replaceChildren(...nodes.flat().filter(Boolean)); },
      fail: (e) => { step.hidden = true; body.replaceChildren(el('p', { class: 'error', text: (e && e.message) || String(e) })); }
    };
  }

  /* -------------------------------------------------------- site + settings */
  function renderSite() {
    const base = siteBase();
    $('#sitePill').textContent = base ? base.replace(/^https?:\/\//, '') : 'not set';
    const warn = $('#siteWarn');
    let host = '';
    try { host = new URL(base).hostname; } catch (e) { /* ignore */ }
    if (!base) {
      warn.textContent = 'Enter your site address in the connection settings so the QR codes know where to point.';
      warn.hidden = false;
    } else if (/\.github\.io$/.test(host) || host === 'localhost' || host === '127.0.0.1') {
      warn.textContent = 'Right now your QR codes would point to ' + host + '. Set up your custom domain, then open this page from it (or enter it in the connection settings) before printing stickers.';
      warn.hidden = false;
    } else warn.hidden = true;
  }

  function writeCfgForm() {
    const c = state.cfg;
    $('#cfgOwner').value = c.owner; $('#cfgRepo').value = c.repo; $('#cfgBranch').value = c.branch;
    $('#cfgToken').value = c.token; $('#cfgSite').value = c.siteUrl;
    const ok = c.token && c.owner && c.repo;
    $('#connState').textContent = ok ? c.owner + '/' + c.repo : 'not set up';
    $('#settings').open = !c.token;
  }
  function readCfgForm() {
    const c = state.cfg;
    c.owner = $('#cfgOwner').value.trim(); c.repo = $('#cfgRepo').value.trim();
    c.branch = $('#cfgBranch').value.trim() || 'main'; c.token = $('#cfgToken').value.trim();
    c.siteUrl = $('#cfgSite').value.trim();
  }

  async function saveAndTest(e) {
    e.preventDefault();
    readCfgForm(); saveCfg(); renderSite();
    const out = $('#cfgMsg');
    out.className = 'msg'; out.textContent = 'Checking…';
    try {
      if (!state.cfg.token) throw new Error('Paste your access token first.');
      const info = await gh().getRepo();
      await gh().getRef();
      out.textContent = 'Connected to ' + info.full_name + '.';
      $('#connState').textContent = info.full_name;
      await refreshLibrary();
    } catch (err) { out.className = 'msg error'; out.textContent = err.message; }
  }

  function requireConn() {
    if (state.cfg.token && state.cfg.owner && state.cfg.repo) return true;
    $('#settings').open = true;
    $('#cfgMsg').className = 'msg error';
    $('#cfgMsg').textContent = 'Add your GitHub details first.';
    $('#settings').scrollIntoView && $('#settings').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return false;
  }

  /* ----------------------------------------------------------------- library */
  const sortedBooks = () => [...state.manifest.books].sort(
    (a, b) => (b.added || '').localeCompare(a.added || '') || a.title.localeCompare(b.title));

  async function refreshLibrary() {
    const err = $('#libErr');
    if (!state.cfg.token) { renderLibrary(); return; }
    try {
      const g = gh();
      const head = (await g.getRef()).object.sha;
      state.manifest = SB.parseManifest(await g.getText('books.json', head));
      err.hidden = true;
    } catch (e) { err.textContent = 'Could not load the library: ' + e.message; err.hidden = false; }
    renderLibrary();
  }

  function updatePrintLabel() {
    const n = state.selected.size;
    $('#printBtn').textContent = n ? 'Print stickers (' + n + ' selected)' : 'Print all stickers';
  }

  function renderLibrary() {
    const books = sortedBooks();
    $('#count').textContent = books.length ? '(' + books.length + ')' : '';
    $('#empty').hidden = books.length > 0;
    $('#printBtn').disabled = !books.length; $('#rebuild').disabled = !books.length;
    state.selected = new Set([...state.selected].filter((id) => books.some((b) => b.id === id)));
    updatePrintLabel();
    $('#library').replaceChildren(...books.map((b) => {
      const url = SB.bookUrl(siteBase(), b.id);
      return el('li', { class: 'book' },
        el('label', { class: 'pick', title: 'Select for printing' },
          el('input', {
            type: 'checkbox', checked: state.selected.has(b.id),
            onchange: (e) => { e.target.checked ? state.selected.add(b.id) : state.selected.delete(b.id); updatePrintLabel(); }
          })),
        el('div', { class: 'info' },
          el('div', { class: 'name', text: b.title }),
          el('div', { class: 'meta', text: [b.reader && 'Read by ' + b.reader, b.bytes && SB.formatBytes(b.bytes), b.added].filter(Boolean).join(' · ') }),
          el('a', { class: 'url', href: url, target: '_blank', rel: 'noopener', text: url.replace(/^https?:\/\//, '') })),
        el('div', { class: 'btns' },
          btn('QR code', () => showQr(b)),
          btn('Copy link', async () => toast((await copy(url)) ? 'Link copied' : 'Could not copy')),
          btn('Edit', () => openEdit(b)),
          btn('Replace audio', () => { replaceTarget = b; $('#replaceInput').value = ''; $('#replaceInput').click(); }),
          btn('Delete', () => deleteBook(b), 'danger')));
    }));
  }

  /* ------------------------------------------------------------------- queue */
  function addFiles(list) {
    for (const f of list) {
      const ext = SB.extOf(f.name);
      const row = { file: f, title: SB.titleFromFilename(f.name), reader: state.cfg.lastReader || '', error: '', warn: '' };
      if (!SB.isAudioExt(ext)) row.error = 'Not a supported audio file. Use MP3 or M4A.';
      else if (f.size > MAX_BYTES) row.error = 'Too large (' + SB.formatBytes(f.size) + '). Keep recordings under 60 MB.';
      else row.warn = SB.audioWarning(ext, f.size);
      state.queue.push(row);
    }
    renderQueue();
  }

  function renderQueue() {
    $('#queue').replaceChildren(...state.queue.map((row) => {
      const head = el('div', { class: 'qhead' },
        el('span', { class: 'fname', text: row.file.name }),
        el('span', { class: 'fsize', text: SB.formatBytes(row.file.size) }),
        btn('Remove', () => { state.queue = state.queue.filter((r) => r !== row); renderQueue(); }));
      if (row.error) return el('li', { class: 'qrow bad' }, head, el('p', { class: 'error', text: row.error }));
      const title = el('input', { type: 'text', value: row.title, placeholder: 'Book title', 'aria-label': 'Title' });
      const reader = el('input', { type: 'text', value: row.reader, placeholder: 'Optional', 'aria-label': 'Read by' });
      title.addEventListener('input', () => { row.title = title.value; updatePublish(); });
      reader.addEventListener('input', () => { row.reader = reader.value; });
      return el('li', { class: 'qrow' }, head,
        el('div', { class: 'fields' }, el('label', {}, 'Title', title), el('label', {}, 'Read by', reader)),
        row.warn ? el('p', { class: 'warn', text: row.warn }) : null);
    }));
    $('#clearQueue').hidden = !state.queue.length;
    updatePublish();
  }

  function updatePublish() {
    const ok = state.queue.filter((r) => !r.error);
    const ready = ok.length > 0 && ok.every((r) => r.title.trim());
    const b = $('#publish');
    b.disabled = !ready;
    b.textContent = ok.length > 1 ? 'Publish ' + ok.length + ' recordings' : 'Publish';
  }

  /* ----------------------------------------------------------- transactions */
  async function runTx(label, build, after) {
    if (state.busy || !requireConn()) return;
    setBusy(true);
    const s = startStatus(label);
    try {
      await gh().transact(build, s.step);
      await refreshLibrary();
      s.done(after ? after() : el('p', { text: 'Done.' }));
    } catch (e) { s.fail(e); }
    finally { setBusy(false); }
  }

  const findBook = (m, id) => {
    const b = m.books.find((x) => x.id === id);
    if (!b) throw new Error('That book is no longer in the library. Refresh and try again.');
    return b;
  };

  async function publish() {
    const rows = state.queue.filter((r) => !r.error);
    if (!rows.length) return;
    const lastReader = (rows.find((r) => r.reader.trim()) || { reader: '' }).reader.trim();
    let created = [];
    await runTx(
      rows.length === 1 ? 'Publishing 1 recording' : 'Publishing ' + rows.length + ' recordings',
      async (ctx) => {
        const m = SB.parseManifest(await ctx.readText('books.json'));
        const taken = {}; m.books.forEach((b) => { taken[b.id] = 1; });
        const upserts = []; created = [];
        for (const r of rows) {
          r.b64 = r.b64 || await fileToBase64(r.file);
          const id = SB.makeId(taken); taken[id] = 1;
          const book = {
            id, title: r.title.trim(), reader: r.reader.trim(),
            audio: 'audio/' + id + '.' + SB.extOf(r.file.name), added: SB.today(), bytes: r.file.size
          };
          m.books.push(book); created.push(book);
          upserts.push({ path: book.audio, base64: r.b64 }, { path: SB.pagePath(id), text: SB.renderBookPage(book) });
        }
        upserts.push({ path: 'books.json', text: SB.serializeManifest(m) });
        return { message: created.length === 1 ? 'Add "' + created[0].title + '"' : 'Add ' + created.length + ' recordings', upserts, deletes: [] };
      },
      () => {
        state.queue = []; renderQueue();
        if (lastReader) { state.cfg.lastReader = lastReader; saveCfg(); }
        return publishedSummary(created);
      });
  }

  function publishedSummary(books) {
    const items = books.map((b) => {
      const url = SB.bookUrl(siteBase(), b.id);
      const badge = el('span', { class: 'badge', text: 'publishing…' });
      watchLive(url, badge);
      return el('li', {},
        el('strong', { text: b.title }), badge,
        el('a', { class: 'url', href: url, target: '_blank', rel: 'noopener', text: url.replace(/^https?:\/\//, '') }),
        btn('QR code', () => showQr(b)));
    });
    return [
      el('p', { text: 'Saved to GitHub. Pages usually goes live within a minute or two.' }),
      el('ul', {}, items),
      el('div', { class: 'actions' }, btn('Print these stickers', () => openPrint(books), 'primary'))
    ];
  }

  async function watchLive(url, badge) {
    const started = Date.now();
    while (Date.now() - started < 5 * 60 * 1000) {
      try {
        const r = await fetch(url + '?_=' + Date.now(), { cache: 'no-store' });
        if (r.ok) { badge.textContent = 'live'; badge.classList.add('live'); return; }
      } catch (e) { /* not reachable yet */ }
      badge.textContent = 'building…';
      await sleep(6000);
    }
    badge.textContent = 'still building. Check again in a bit';
  }

  function openEdit(book) {
    editTarget = book;
    $('#editTitle').value = book.title; $('#editReader').value = book.reader || '';
    openDlg($('#editDlg'));
  }
  async function saveEdit() {
    const book = editTarget;
    const title = $('#editTitle').value.trim(), reader = $('#editReader').value.trim();
    closeDlg($('#editDlg'));
    if (!book || !title) return;
    await runTx('Saving changes', async (ctx) => {
      const m = SB.parseManifest(await ctx.readText('books.json'));
      const b = findBook(m, book.id);
      b.title = title; b.reader = reader;
      return {
        message: 'Edit "' + title + '"',
        upserts: [{ path: SB.pagePath(b.id), text: SB.renderBookPage(b) }, { path: 'books.json', text: SB.serializeManifest(m) }],
        deletes: []
      };
    }, () => el('p', { text: 'Saved. The link and sticker did not change.' }));
  }

  async function replaceAudio(file) {
    const book = replaceTarget;
    if (!book || !file) return;
    const ext = SB.extOf(file.name);
    if (!SB.isAudioExt(ext)) { toast('That is not a supported audio file.'); return; }
    if (file.size > MAX_BYTES) { toast('That file is too large (limit 60 MB).'); return; }
    let b64;
    await runTx('Replacing audio for "' + book.title + '"', async (ctx) => {
      b64 = b64 || await fileToBase64(file);
      const m = SB.parseManifest(await ctx.readText('books.json'));
      const b = findBook(m, book.id);
      const oldAudio = b.audio, newAudio = 'audio/' + b.id + '.' + ext;
      b.audio = newAudio; b.bytes = file.size; b.rev = (b.rev || 0) + 1;
      return {
        message: 'Replace audio for "' + b.title + '"',
        upserts: [
          { path: newAudio, base64: b64 },
          { path: SB.pagePath(b.id), text: SB.renderBookPage(b) },
          { path: 'books.json', text: SB.serializeManifest(m) }
        ],
        deletes: oldAudio !== newAudio && SB.isRepoPath(oldAudio) ? [oldAudio] : []
      };
    }, () => el('p', { text: 'Audio replaced. The same sticker now plays the new recording.' }));
  }

  async function deleteBook(book) {
    if (!confirm('Delete "' + book.title + '"?\n\nIts page and audio are removed, and any printed sticker will stop working.')) return;
    await runTx('Deleting "' + book.title + '"', async (ctx) => {
      const m = SB.parseManifest(await ctx.readText('books.json'));
      const b = findBook(m, book.id);
      m.books = m.books.filter((x) => x.id !== b.id);
      return {
        message: 'Delete "' + b.title + '"',
        upserts: [{ path: 'books.json', text: SB.serializeManifest(m) }],
        deletes: [SB.pagePath(b.id)].concat(SB.isRepoPath(b.audio) ? [b.audio] : [])
      };
    }, () => el('p', { text: 'Deleted.' }));
  }

  async function rebuildPages() {
    let n = 0;
    await runTx('Rebuilding pages', async (ctx) => {
      const m = SB.parseManifest(await ctx.readText('books.json'));
      n = m.books.length;
      return { message: 'Rebuild book pages', upserts: m.books.map((b) => ({ path: SB.pagePath(b.id), text: SB.renderBookPage(b) })), deletes: [] };
    }, () => el('p', { text: 'Rebuilt ' + n + ' page' + (n === 1 ? '' : 's') + '.' }));
  }

  /* -------------------------------------------------------------- QR + print */
  let qrCurrent = null, editTarget = null, replaceTarget = null, printTargets = [];

  function needSite() {
    if (siteBase()) return true;
    $('#settings').open = true; toast('Enter your site address first.');
    return false;
  }

  function showQr(book) {
    if (!needSite()) return;
    const url = SB.bookUrl(siteBase(), book.id);
    qrCurrent = { book, url };
    $('#qrTitle').textContent = book.title;
    $('#qrBox').innerHTML = SB.qrSvg(url, { ecl: 'Q' });
    $('#qrUrl').textContent = url;
    openDlg($('#qrDlg'));
  }

  function openPrint(books) {
    if (!needSite()) return;
    printTargets = books;
    $('#printWhat').textContent = books.length + ' sticker' + (books.length === 1 ? '' : 's') + ' will be on the sheet.';
    openDlg($('#printDlg'));
  }
  function doPrint() {
    const items = printTargets.map((b) => ({ title: b.title, url: SB.bookUrl(siteBase(), b.id) }));
    const html = SB.printSheetHtml(items, {
      sizeCm: parseFloat($('#printSize').value) || 3,
      labels: $('#printLabels').checked, guides: $('#printGuides').checked
    });
    window.open(URL.createObjectURL(new Blob([html], { type: 'text/html' })), '_blank');
    closeDlg($('#printDlg'));
  }

  /* -------------------------------------------------------------------- init */
  function init() {
    writeCfgForm(); renderSite(); renderQueue(); renderLibrary();

    $('#cfgForm').addEventListener('submit', saveAndTest);
    $('#files').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => addFiles([...e.dataTransfer.files]));
    $('#publish').addEventListener('click', publish);
    $('#clearQueue').addEventListener('click', () => { state.queue = []; renderQueue(); });
    $('#refresh').addEventListener('click', async () => { await refreshLibrary(); toast('Library refreshed'); });
    $('#rebuild').addEventListener('click', rebuildPages);
    $('#printBtn').addEventListener('click', () => {
      const all = sortedBooks();
      const sel = all.filter((b) => state.selected.has(b.id));
      openPrint(sel.length ? sel : all);
    });
    $('#replaceInput').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) replaceAudio(f); });

    $('#qrPng').addEventListener('click', async () => {
      if (!qrCurrent) return;
      download(await SB.qrPngBlob(qrCurrent.url, 1024), SB.slug(qrCurrent.book.title) + '-' + qrCurrent.book.id + '.png');
    });
    $('#qrSvg').addEventListener('click', () => {
      if (!qrCurrent) return;
      download(new Blob([SB.qrSvg(qrCurrent.url, { ecl: 'Q' })], { type: 'image/svg+xml' }), SB.slug(qrCurrent.book.title) + '-' + qrCurrent.book.id + '.svg');
    });
    $('#qrCopy').addEventListener('click', async () => { if (qrCurrent) toast((await copy(qrCurrent.url)) ? 'Link copied' : 'Could not copy'); });

    $('#editForm').addEventListener('submit', (e) => { e.preventDefault(); saveEdit(); });
    $('#editCancel').addEventListener('click', () => closeDlg($('#editDlg')));
    $('#printForm').addEventListener('submit', (e) => { e.preventDefault(); doPrint(); });
    $('#printCancel').addEventListener('click', () => closeDlg($('#printDlg')));

    if (state.cfg.token) refreshLibrary();
  }

  init();
  // exposed for tests
  window.__sbAdmin = { state, addFiles, publish, refreshLibrary };
})();
