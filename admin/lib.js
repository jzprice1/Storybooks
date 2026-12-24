/*! Storybooks shared helpers.
 *  Browser: exposes window.SB.   Node (tests): module.exports.
 *  Everything the admin page does that is worth testing lives here. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SB = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Small utilities
   * ------------------------------------------------------------------ */
  var ID_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'; // no 0/1/i/l/o: easy to read aloud

  var AUDIO_TYPES = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
    ogg: 'audio/ogg', opus: '', webm: 'audio/webm', flac: 'audio/flac'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function randomBytes(n) {
    var b = new Uint8Array(n);
    var c = root.crypto && root.crypto.getRandomValues ? root.crypto : require('crypto').webcrypto;
    c.getRandomValues(b);
    return b;
  }

  /** Short, unguessable, sticker-friendly id like "k7q2m". `taken` is {id:true}. */
  function makeId(taken, len) {
    len = len || 5;
    taken = taken || {};
    for (var tries = 0; tries < 200; tries++) {
      var bytes = randomBytes(len), out = '';
      for (var i = 0; i < len; i++) out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
      if (!taken[out]) return out;
    }
    return makeId(taken, len + 1);
  }

  function extOf(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }
  function isAudioExt(ext) { return Object.prototype.hasOwnProperty.call(AUDIO_TYPES, ext); }
  function audioMime(ext) { return AUDIO_TYPES[ext] || ''; }

  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  function audioWarning(ext, bytes) {
    var out = [];
    if (ext === 'wav') out.push('WAV files are very large. MP3 or M4A will load much faster.');
    else if (ext === 'ogg' || ext === 'opus' || ext === 'webm' || ext === 'flac')
      out.push('This format may not play on every iPhone. MP3 or M4A is safest.');
    if (bytes > 25 * 1024 * 1024) out.push('Large file (' + formatBytes(bytes) + '). It will be slow on cell data; a lower bitrate would help.');
    return out.join(' ');
  }

  function titleFromFilename(name) {
    var t = String(name || '').replace(/\.[a-z0-9]+$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!/\s/.test(t)) t = t.replace(/-+/g, ' ');
    return t.replace(/(^|\s)([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
  }

  function slug(s) {
    var t = String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return t || 'book';
  }

  function today() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function normalizeBase(u) {
    u = String(u || '').trim().replace(/\/+$/, '');
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }
  function bookUrl(base, id) { return normalizeBase(base) + '/b/' + id + '/'; }
  function pagePath(id) { return 'b/' + id + '/index.html'; }
  function isRepoPath(audio) { return !/^https?:\/\//i.test(audio || ''); }

  /* ------------------------------------------------------------------ *
   * Manifest (books.json)
   * ------------------------------------------------------------------ */
  function emptyManifest() { return { version: 1, books: [] }; }
  function parseManifest(text) {
    if (text == null || !String(text).trim()) return emptyManifest();
    var m;
    try { m = JSON.parse(text); } catch (e) { throw new Error('books.json in the repo is not valid JSON.'); }
    if (!m || !Array.isArray(m.books)) throw new Error('books.json in the repo has an unexpected shape.');
    return m;
  }
  function serializeManifest(m) { return JSON.stringify(m, null, 2) + '\n'; }

  /* ------------------------------------------------------------------ *
   * The per-book player page (self-contained: one request, then audio)
   * ------------------------------------------------------------------ */
  var PLAYER_CSS = [
    ':root{--bg:#fdf6ec;--card:#fffaf2;--ink:#3b2f29;--muted:#8a766a;--accent:#e2623f;--on:#fff;--track:#ecdcc8;--shadow:0 12px 32px rgba(110,70,40,.16)}',
    '@media (prefers-color-scheme:dark){:root{--bg:#1c1713;--card:#281f19;--ink:#f6ece1;--muted:#b7a393;--accent:#f0805c;--on:#2a1208;--track:#3f342b;--shadow:0 12px 32px rgba(0,0,0,.45)}}',
    '*{box-sizing:border-box}',
    'body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom));background:var(--bg);color:var(--ink);font-family:ui-rounded,"SF Pro Rounded",Nunito,"Segoe UI",system-ui,sans-serif;-webkit-text-size-adjust:100%}',
    'main{width:min(100%,440px);padding:28px 24px 26px;border-radius:28px;background:var(--card);box-shadow:var(--shadow);text-align:center}',
    '.mark{width:56px;height:56px;color:var(--accent)}',
    '.nav{text-align:left;margin:-8px 0 6px -8px}',
    '.lib{display:inline-block;padding:10px 12px;border-radius:99px;color:var(--muted);font-size:.95rem;text-decoration:none;-webkit-tap-highlight-color:transparent}',
    '.lib:hover,.lib:focus-visible{color:var(--ink);background:var(--track);outline:none}',
    '.kicker{margin:10px 0 6px;font-size:.75rem;letter-spacing:.16em;text-transform:uppercase;color:var(--muted)}',
    'h1{margin:0 0 6px;font:600 clamp(1.6rem,7vw,2.2rem)/1.15 "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;text-wrap:balance}',
    '.reader{margin:0;color:var(--muted)}',
    '#ui{margin-top:26px}',
    '.row{display:flex;align-items:center;justify-content:center;gap:20px}',
    'button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}',
    '.play{width:112px;height:112px;border:0;border-radius:50%;background:var(--accent);color:var(--on);display:grid;place-items:center;box-shadow:0 10px 24px rgba(226,98,63,.35);transition:transform .12s}',
    '.play:active{transform:scale(.96)}',
    '.play svg{width:46px;height:46px;fill:currentColor}',
    '.i-pause{display:none}',
    '.play[data-state=playing] .i-play{display:none}',
    '.play[data-state=playing] .i-pause{display:block}',
    '.wait .play{opacity:.7}',
    '.skip{width:56px;height:56px;border-radius:50%;border:2px solid var(--track);background:transparent;display:grid;place-items:center;align-content:center;line-height:1;padding:0}',
    '.skip span{font-size:1.35rem}',
    '.skip small{font-size:.7rem;font-weight:700;color:var(--muted);margin-top:-2px}',
    'button:focus-visible,.seek:focus-visible{outline:3px solid var(--ink);outline-offset:3px}',
    '.seek{display:block;width:100%;height:30px;margin:28px 0 4px;background:transparent;-webkit-appearance:none;appearance:none}',
    '.seek::-webkit-slider-runnable-track{height:10px;border-radius:5px;background:linear-gradient(to right,var(--accent) var(--p,0%),var(--track) var(--p,0%))}',
    '.seek::-webkit-slider-thumb{-webkit-appearance:none;width:26px;height:26px;margin-top:-8px;border-radius:50%;background:var(--accent);border:4px solid var(--card);box-shadow:0 1px 4px rgba(0,0,0,.3)}',
    '.seek::-moz-range-track{height:10px;border-radius:5px;background:var(--track)}',
    '.seek::-moz-range-progress{height:10px;border-radius:5px;background:var(--accent)}',
    '.seek::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:var(--accent);border:4px solid var(--card)}',
    '.times{display:flex;justify-content:space-between;color:var(--muted);font-size:.9rem;font-variant-numeric:tabular-nums}',
    '.restart{margin-top:16px;padding:6px 10px;border:0;background:none;color:var(--muted);text-decoration:underline}',
    '.msg{margin:16px 0 0;color:var(--muted);font-size:.95rem}',
    '.msg a{color:var(--accent)}',
    'audio{display:block;width:100%;margin-top:22px}',
    '[hidden]{display:none!important}'
  ].join('\n');

  var PLAYER_JS = [
    '(function(){',
    'var audio=document.getElementById("a"),ui=document.getElementById("ui"),main=document.querySelector("main");',
    'if(!audio||!ui||!main)return;',
    'var id=main.getAttribute("data-id")||"",title=main.getAttribute("data-title")||"",reader=main.getAttribute("data-reader")||"";',
    'function q(s){return ui.querySelector(s)}',
    'var play=q(".play"),back=q(".back"),fwd=q(".fwd"),seek=q(".seek"),cur=q(".cur"),dur=q(".dur"),again=q(".restart"),msg=q(".msg");',
    'var KEY="sb:pos:"+id,lastSave=0;',
    'function get(){try{return parseFloat(localStorage.getItem(KEY))||0}catch(e){return 0}}',
    'function put(v){try{if(v>0)localStorage.setItem(KEY,String(v));else localStorage.removeItem(KEY)}catch(e){}}',
    'function fmt(s){if(!isFinite(s)||s<0)s=0;s=Math.floor(s);var m=Math.floor(s/60),r=s%60;return m+":"+(r<10?"0":"")+r}',
    'function paint(){var d=audio.duration,t=audio.currentTime||0,ok=isFinite(d)&&d>0;',
    'seek.max=ok?d:100;seek.value=t;seek.style.setProperty("--p",(ok?t/d*100:0)+"%");',
    'cur.textContent=fmt(t);dur.textContent=ok?fmt(d):"--:--";',
    'seek.setAttribute("aria-valuetext",fmt(t)+" of "+(ok?fmt(d):"unknown"))}',
    'function state(s){play.setAttribute("data-state",s);play.setAttribute("aria-label",s==="playing"?"Pause":"Play")}',
    'audio.removeAttribute("controls");audio.style.display="none";ui.hidden=false;paint();',
    'play.addEventListener("click",function(){if(audio.paused){var p=audio.play();if(p&&p.catch)p.catch(function(){state("paused")})}else audio.pause()});',
    'back.addEventListener("click",function(){audio.currentTime=Math.max(0,audio.currentTime-10)});',
    'fwd.addEventListener("click",function(){var d=audio.duration;audio.currentTime=isFinite(d)?Math.min(d,audio.currentTime+10):audio.currentTime+10});',
    'seek.addEventListener("input",function(){audio.currentTime=parseFloat(seek.value)||0;paint()});',
    'again.addEventListener("click",function(){audio.currentTime=0;again.hidden=true;put(0);paint()});',
    'audio.addEventListener("loadedmetadata",function(){var s=get();if(s>5&&isFinite(audio.duration)&&s<audio.duration-5){audio.currentTime=s;again.hidden=false}paint()});',
    'audio.addEventListener("durationchange",paint);',
    'audio.addEventListener("timeupdate",function(){paint();var n=Date.now();if(n-lastSave>2000&&!audio.paused){lastSave=n;put(audio.currentTime)}});',
    'audio.addEventListener("play",function(){state("playing");msg.hidden=true});',
    'audio.addEventListener("pause",function(){state("paused");put(audio.ended?0:audio.currentTime)});',
    'audio.addEventListener("ended",function(){state("paused");put(0);audio.currentTime=0;paint()});',
    'audio.addEventListener("waiting",function(){ui.classList.add("wait")});',
    'audio.addEventListener("playing",function(){ui.classList.remove("wait")});',
    'audio.addEventListener("canplay",function(){ui.classList.remove("wait")});',
    'audio.addEventListener("error",function(){msg.hidden=false});',
    'if("mediaSession" in navigator&&typeof MediaMetadata!=="undefined"){var ms=navigator.mediaSession;',
    'function on(a,f){try{ms.setActionHandler(a,f)}catch(e){}}',
    'try{ms.metadata=new MediaMetadata({title:title,artist:reader||"Storybooks"})}catch(e){}',
    'on("play",function(){audio.play()});on("pause",function(){audio.pause()});',
    'on("seekbackward",function(){back.click()});on("seekforward",function(){fwd.click()});',
    'on("seekto",function(d){if(d&&typeof d.seekTime==="number")audio.currentTime=d.seekTime})}',
    '})();'
  ].join('\n');

  function audioSrc(book) {
    var a = book.audio || '';
    var src = isRepoPath(a) ? '../../' + a.split('/').map(encodeURIComponent).join('/') : a;
    if (book.rev) src += (src.indexOf('?') < 0 ? '?' : '&') + 'v=' + encodeURIComponent(book.rev);
    return src;
  }

  function renderBookPage(book) {
    var title = String(book.title || 'Story').trim();
    var reader = String(book.reader || '').trim();
    var src = audioSrc(book);
    var mime = audioMime(extOf((book.audio || '').split('?')[0]));
    return [
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
      '<meta name="robots" content="noindex,nofollow">',
      '<meta name="theme-color" content="#fdf6ec">',
      '<link rel="icon" href="data:,">',
      '<title>' + esc(title) + '</title>',
      '<style>' + PLAYER_CSS + '</style>',
      '</head>',
      '<body>',
      '<main data-id="' + esc(book.id) + '" data-title="' + esc(title) + '" data-reader="' + esc(reader) + '">',
      '<nav class="nav"><a class="lib" href="../../">\u2190 All stories</a></nav>',
      '<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 18c-6-4-14-5-22-4v32c8-1 16 0 22 4 6-4 14-5 22-4V14c-8-1-16 0-22 4z" fill="currentColor" opacity=".18"/><path d="M32 18v32M10 14v32c8-1 16 0 22 4M54 14v32c-8-1-16 0-22 4" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      '<p class="kicker">Story time</p>',
      '<h1>' + esc(title) + '</h1>',
      reader ? '<p class="reader">Read by ' + esc(reader) + '</p>' : '',
      '<div id="ui" hidden>',
      '<div class="row">',
      '<button class="skip back" type="button" aria-label="Back 10 seconds"><span aria-hidden="true">↺</span><small>10</small></button>',
      '<button class="play" type="button" data-state="paused" aria-label="Play"><svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg><svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4.2" height="14" rx="1.2"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2"/></svg></button>',
      '<button class="skip fwd" type="button" aria-label="Forward 10 seconds"><span aria-hidden="true">↻</span><small>10</small></button>',
      '</div>',
      '<input class="seek" type="range" min="0" max="100" step="0.1" value="0" aria-label="Position in the story">',
      '<div class="times"><span class="cur">0:00</span><span class="dur">--:--</span></div>',
      '<button class="restart" type="button" hidden>Start over</button>',
      '<p class="msg" hidden>This recording will not play right now. <a href="' + esc(src) + '" download>Download it</a> instead.</p>',
      '</div>',
      '<audio id="a" controls preload="metadata"><source src="' + esc(src) + '"' + (mime ? ' type="' + mime + '"' : '') + '><p><a href="' + esc(src) + '">Download the recording</a></p></audio>',
      '</main>',
      '<script>' + PLAYER_JS + '</script>',
      '</body>',
      '</html>',
      ''
    ].join('\n');
  }

  /* ------------------------------------------------------------------ *
   * QR codes (rendered by us from the module matrix, so SVG and PNG agree)
   * ------------------------------------------------------------------ */
  function qrFactory() {
    if (typeof root.qrcode === 'function') return root.qrcode;
    if (typeof require === 'function') return require('qrcode-generator');
    throw new Error('QR library is not loaded.');
  }

  function qrMatrix(text, ecl) {
    var qr = qrFactory()(0, ecl || 'Q');
    qr.addData(text, 'Byte');
    qr.make();
    var n = qr.getModuleCount(), rows = [];
    for (var r = 0; r < n; r++) {
      var row = [];
      for (var c = 0; c < n; c++) row.push(!!qr.isDark(r, c));
      rows.push(row);
    }
    return rows;
  }

  function qrSvg(text, opts) {
    opts = opts || {};
    var m = qrMatrix(text, opts.ecl), n = m.length;
    var q = opts.margin == null ? 4 : opts.margin, size = n + q * 2, d = '';
    for (var r = 0; r < n; r++) {
      var c = 0;
      while (c < n) {
        if (m[r][c]) {
          var s = c;
          while (c < n && m[r][c]) c++;
          d += 'M' + (s + q) + ' ' + (r + q) + 'h' + (c - s) + 'v1h-' + (c - s) + 'z';
        } else c++;
      }
    }
    var px = size * 10;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px + '" viewBox="0 0 ' + size + ' ' + size +
      '" shape-rendering="crispEdges"><rect width="' + size + '" height="' + size + '" fill="#fff"/><path fill="#000" d="' + d + '"/></svg>';
  }

  function qrPngBlob(text, px, opts) {
    return new Promise(function (resolve, reject) {
      try {
        var m = qrMatrix(text, (opts && opts.ecl) || 'Q'), n = m.length, q = 4, total = n + q * 2;
        var scale = Math.max(1, Math.round((px || 1024) / total));
        var cv = document.createElement('canvas');
        cv.width = cv.height = total * scale;
        var g = cv.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
        g.fillStyle = '#000';
        for (var r = 0; r < n; r++) for (var c = 0; c < n; c++)
          if (m[r][c]) g.fillRect((c + q) * scale, (r + q) * scale, scale, scale);
        cv.toBlob(function (b) { b ? resolve(b) : reject(new Error('Could not create the PNG.')); }, 'image/png');
      } catch (e) { reject(e); }
    });
  }

  /** A printable page of stickers. items: [{title, url}] */
  function printSheetHtml(items, opt) {
    opt = opt || {};
    var size = opt.sizeCm || 3;
    var cells = items.map(function (it) {
      return '<figure class="cell' + (opt.guides ? ' g' : '') + '">' + qrSvg(it.url, { ecl: 'Q' }) +
        (opt.labels ? '<figcaption>' + esc(it.title) + '</figcaption>' : '') + '</figure>';
    }).join('\n');
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">' +
      '<title>Storybook stickers</title><style>' +
      '@page{margin:12mm}body{margin:0;font-family:system-ui,sans-serif;color:#000}' +
      '.bar{padding:12px 16px;background:#f4efe8;font-size:14px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}' +
      '.bar button{font:inherit;padding:8px 14px;border-radius:8px;border:0;background:#d9573a;color:#fff;cursor:pointer}' +
      '@media print{.bar{display:none}}' +
      '.sheet{display:flex;flex-wrap:wrap;gap:6mm;padding:12px 16px}@media print{.sheet{padding:0}}' +
      '.cell{margin:0;width:' + size + 'cm;break-inside:avoid;text-align:center}' +
      '.cell svg{display:block;width:' + size + 'cm;height:' + size + 'cm}' +
      '.cell.g svg{outline:.2mm dashed #aaa}' +
      'figcaption{font-size:7pt;line-height:1.15;margin-top:1mm;max-height:2.3em;overflow:hidden}' +
      '</style></head><body><div class="bar"><button onclick="window.print()">Print</button>' +
      '<span>Choose “Actual size” (100%) in the print dialog so each code stays ' + size + ' cm.</span></div>' +
      '<div class="sheet">' + cells + '</div></body></html>';
  }

  /* ------------------------------------------------------------------ *
   * GitHub client: atomic multi-file commits through the Git Data API
   * ------------------------------------------------------------------ */
  function explain(status, data) {
    var msg = (data && data.message) || '';
    if (status === 401) return 'GitHub did not accept that token. It may be mistyped or expired. Create a new one.';
    if (status === 403 && /rate limit/i.test(msg)) return 'GitHub rate limit reached. Wait a few minutes and try again.';
    if (status === 403) return 'GitHub says this token is not allowed to do that. It needs "Contents: Read and write" on this repository.';
    if (status === 404) return 'GitHub could not find that repository or branch. Check the owner, repo and branch names, and that the token has access to the repo.';
    if (status === 409) return msg || 'GitHub reported a conflict. Is the repository empty?';
    return 'GitHub error ' + status + (msg ? ': ' + msg : '');
  }

  function b64ToText(b64) {
    var bin = root.atob(String(b64).replace(/\s/g, ''));
    return new TextDecoder('utf-8').decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); }));
  }

  function GitHub(cfg) {
    this.owner = cfg.owner; this.repo = cfg.repo;
    this.branch = cfg.branch || 'main'; this.token = cfg.token;
    this.api = String(cfg.apiBase || root.SB_API_BASE || 'https://api.github.com').replace(/\/+$/, '');
    this._fetch = cfg.fetch || function (u, o) { return root.fetch(u, o); };
    this._repoPath = '/repos/' + encodeURIComponent(this.owner) + '/' + encodeURIComponent(this.repo);
    this._branchPath = this.branch.split('/').map(encodeURIComponent).join('/');
  }

  GitHub.prototype._req = async function (method, path, body) {
    var headers = {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + this.token,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var res;
    try {
      res = await this._fetch(this.api + path, {
        method: method, headers: headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      throw new Error('Could not reach GitHub. Check your internet connection.');
    }
    var text = await res.text(), data = null;
    if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (!res.ok) {
      var err = new Error(explain(res.status, data));
      err.status = res.status; err.data = data;
      throw err;
    }
    return data;
  };

  GitHub.prototype.getRepo = function () { return this._req('GET', this._repoPath); };
  GitHub.prototype.getRef = function () { return this._req('GET', this._repoPath + '/git/ref/heads/' + this._branchPath); };

  /** Text of a file at a given commit/branch, or null if it does not exist. */
  GitHub.prototype.getText = async function (path, ref) {
    var url = this._repoPath + '/contents/' + path.split('/').map(encodeURIComponent).join('/') +
      '?ref=' + encodeURIComponent(ref || this.branch);
    var data;
    try { data = await this._req('GET', url); }
    catch (e) { if (e.status === 404) return null; throw e; }
    var b64 = data.content;
    if (data.encoding === 'none' || b64 == null || b64 === '') {
      b64 = (await this._req('GET', this._repoPath + '/git/blobs/' + data.sha)).content;
    }
    return b64ToText(b64);
  };

  /**
   * Run `build(ctx)` against the newest commit and commit its plan atomically.
   * build returns {message, upserts:[{path,text|base64}], deletes:[path]} (or null for "nothing to do").
   * If someone else pushed in the meantime, the whole thing is re-run on the new head.
   */
  GitHub.prototype.transact = async function (build, progress) {
    var self = this;
    for (var attempt = 0; ; attempt++) {
      var head = (await this.getRef()).object.sha;
      var ctx = { headSha: head, readText: function (p) { return self.getText(p, head); } };
      var plan = await build(ctx);
      if (!plan) return null;
      try { return await this._commitPlan(head, plan, progress); }
      catch (e) { if (e.conflict && attempt < 2) continue; throw e; }
    }
  };

  GitHub.prototype._commitPlan = async function (headSha, plan, progress) {
    var rp = this._repoPath, say = progress || function () {};
    var head = await this._req('GET', rp + '/git/commits/' + headSha);
    var deletes = plan.deletes || [], ups = plan.upserts || [];
    var existing = null;
    if (deletes.length) {
      var t = await this._req('GET', rp + '/git/trees/' + head.tree.sha + '?recursive=1');
      if (!t.truncated) existing = new Set(t.tree.map(function (x) { return x.path; }));
    }
    var entries = [];
    for (var i = 0; i < ups.length; i++) {
      var u = ups[i];
      say('Uploading ' + u.path + ' (' + (i + 1) + ' of ' + ups.length + ')…');
      var blob = await this._req('POST', rp + '/git/blobs',
        u.base64 != null ? { content: u.base64, encoding: 'base64' } : { content: u.text, encoding: 'utf-8' });
      entries.push({ path: u.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    deletes.forEach(function (d) {
      if (!existing || existing.has(d)) entries.push({ path: d, mode: '100644', type: 'blob', sha: null });
    });
    if (!entries.length) return null;
    say('Saving to GitHub…');
    var tree = await this._req('POST', rp + '/git/trees', { base_tree: head.tree.sha, tree: entries });
    var commit = await this._req('POST', rp + '/git/commits', { message: plan.message, tree: tree.sha, parents: [headSha] });
    try {
      await this._req('PATCH', rp + '/git/refs/heads/' + this._branchPath, { sha: commit.sha, force: false });
    } catch (e) {
      if (e.status === 422 || e.status === 409) e.conflict = true;
      throw e;
    }
    return commit;
  };

  return {
    makeId: makeId, extOf: extOf, isAudioExt: isAudioExt, audioMime: audioMime, audioWarning: audioWarning,
    formatBytes: formatBytes, titleFromFilename: titleFromFilename, slug: slug, today: today,
    normalizeBase: normalizeBase, bookUrl: bookUrl, pagePath: pagePath, isRepoPath: isRepoPath,
    emptyManifest: emptyManifest, parseManifest: parseManifest, serializeManifest: serializeManifest,
    renderBookPage: renderBookPage, esc: esc,
    qrMatrix: qrMatrix, qrSvg: qrSvg, qrPngBlob: qrPngBlob, printSheetHtml: printSheetHtml,
    GitHub: GitHub
  };
});
