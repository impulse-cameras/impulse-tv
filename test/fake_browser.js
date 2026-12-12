/* fake_browser.js -- a small stand-in for the TV's browser, so node can run the real inline script of
   screen.html / board.html / index.html with a clock, a network and a page we control. No dependencies.

   These pages are built files (impulse-hq/tools/signage builds them), so the tests read the page as it
   ships and run its own script: what is tested is what a TV loads.

     const fb = require('./fake_browser');
     const p = fb.open('board.html', {search: '?mode=used', routes: {'used.json': {...}}});
                                       // a route: JSON to answer, a status number, null (404), or function (url, page)
     await p.advance(5000);            // run 5 s of timers and settled fetches
     p.net.online = false;             // every request now fails, frames open the browser's error page
     p.el('uName').textContent         // what the page wrote
     p.navs                            // top-level navigations: [{kind: 'reload'|'replace', url, online, at}]

   What is faked: timers and Date (one clock), fetch and XMLHttpRequest (routes, by URL substring), the
   elements the page has by id (read from the HTML: tag, class, inline display, plain text), iframes (a frame
   opened while offline is the browser's error page: its document cannot be read, as on a TV).
   What is not: layout (every size is 0), images, CSS, video. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* The folder holding the built pages: this repo, or a folder given on the command line (a fresh build). */
const args = process.argv.slice(2).filter(function (a) { return a.indexOf('--') !== 0; });
const ROOT = path.resolve(args[0] || path.join(__dirname, '..'));
const START = Date.UTC(2026, 11, 11, 18, 0, 0);          /* 2026-12-11 12:00 in the shop (America/Chicago) */

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function unesc(s) {
  return String(s).replace(/&mdash;/g, '—').replace(/&hellip;/g, '…').replace(/&middot;/g, '·')
    .replace(/&rsquo;/g, '’').replace(/&(nbsp|ensp);/g, ' ')
    .replace(/&#(\d+);/g, function (m, n) { return String.fromCodePoint(+n); })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/* ---------- errors a page throws ---------- */
/* A browser logs an error thrown in a timer and carries on with the rest of the page. So does this, so a
   test can look at what the TV shows afterwards: each different error is printed once, and done() counts
   them as a failure. */
const thrown = [];
function threw(e) {
  const msg = String((e && e.stack) || e).split('\n').slice(0, 2).join(' ').replace(/\s+/g, ' ');
  if (thrown.indexOf(msg) < 0) console.log('  threw ' + msg);
  thrown.push(msg);
  process.exitCode = 1;                                    /* also when the run never reaches done() */
}

/* ---------- one clock for timers and Date ---------- */
function Clock(start) { this.now = start; this.timers = []; this.n = 0; }
Clock.prototype.set = function (fn, ms, every) {
  const id = ++this.n;
  this.timers.push({id: id, at: this.now + Math.max(0, +ms || 0), fn: fn, every: every ? Math.max(1, +ms || 0) : 0});
  return id;
};
Clock.prototype.clear = function (id) { this.timers = this.timers.filter(function (t) { return t.id !== id; }); };
function settle() { return new Promise(function (r) { setImmediate(r); }); }   /* lets every settled promise chain run */
Clock.prototype.advance = async function (ms) {
  const end = this.now + ms;
  for (;;) {
    let next = null;
    for (const t of this.timers) if (t.at <= end && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
    if (!next) break;
    this.now = Math.max(this.now, next.at);
    if (next.every) next.at += next.every; else this.clear(next.id);
    try { next.fn(); } catch (e) { threw(e); }
    await settle();
  }
  this.now = end;
  await settle();
};

/* ---------- elements ---------- */
function FakeEl(tag, id) {
  this.tagName = String(tag || 'div').toUpperCase();
  this.id = id || '';
  this.className = '';
  this.dataset = {};
  this.children = [];
  this.attrs = {};
  this._text = ''; this._html = ''; this._parent = null; this._q = {}; this._fromPage = false;
  const st = this.style = {};
  Object.defineProperty(st, 'setProperty', {value: function (k, v) { st[k] = String(v); }});
  Object.defineProperty(st, 'removeProperty', {value: function (k) { delete st[k]; }});
  const el = this;
  function names() { return el.className.split(/\s+/).filter(Boolean); }
  this.classList = {
    contains: function (c) { return names().indexOf(c) >= 0; },
    add: function (c) { if (!this.contains(c)) el.className = names().concat(c).join(' '); },
    remove: function (c) { el.className = names().filter(function (x) { return x !== c; }).join(' '); },
    toggle: function (c, on) {
      const want = on === undefined ? !this.contains(c) : !!on;
      if (want) this.add(c); else this.remove(c);
      return want;
    }
  };
}
Object.defineProperties(FakeEl.prototype, {
  textContent: {
    get: function () { return this._text; },
    set: function (v) { this._text = String(v == null ? '' : v); this._html = esc(this._text); this.children = []; }
  },
  innerHTML: {
    get: function () { return this._html; },
    set: function (v) { this._html = String(v); this._text = unesc(this._html.replace(/<[^>]*>/g, '')); this.children = []; }
  },
  /* an element read from the page has a parent the test can look at (its own stand-in, made on first use);
     one the script made has a parent only while it is in the page, as in a browser */
  parentNode: {
    get: function () { if (!this._parent && this._fromPage) this._parent = new FakeEl('div'); return this._parent; },
    set: function (v) { this._parent = v; }
  }
});
['offsetWidth', 'offsetHeight', 'offsetLeft', 'clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight',
 'naturalWidth', 'naturalHeight'].forEach(function (k) { FakeEl.prototype[k] = 0; });
FakeEl.prototype.appendChild = function (c) { if (c && typeof c === 'object') { c.parentNode = this; this.children.push(c); } return c; };
FakeEl.prototype.removeChild = function (c) {
  this.children = this.children.filter(function (x) { return x !== c; });
  if (c) c._parent = null;
  return c;
};
FakeEl.prototype.remove = function () { if (this._parent) this._parent.removeChild(this); };
FakeEl.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
FakeEl.prototype.getAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; };
FakeEl.prototype.addEventListener = function () {};
FakeEl.prototype.removeEventListener = function () {};
FakeEl.prototype.querySelector = function (sel) { return this._q[sel] || (this._q[sel] = new FakeEl('div')); };
FakeEl.prototype.querySelectorAll = function () { return []; };
FakeEl.prototype.getElementsByTagName = function () { return []; };
FakeEl.prototype.getContext = function () { return {clearRect: function () {}, fillRect: function () {}, fillStyle: ''}; };

/* Every element the page has by id, with its tag, class, inline display and (when it holds only text) its words. */
function readIds(html) {
  html = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const ids = {}, order = [];
  const re = /<([a-zA-Z][a-zA-Z0-9]*)\b([^<>]*)>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[2];
    const id = /\bid="([^"]+)"/.exec(attrs);
    const cls = /\bclass="([^"]*)"/.exec(attrs);
    const el = new FakeEl(m[1], id ? id[1] : '');
    el._fromPage = true;
    if (cls) el.className = cls[1];
    const disp = /\bstyle="[^"]*display:\s*([a-z-]+)/.exec(attrs);
    if (disp) el.style.display = disp[1];
    const rest = html.slice(re.lastIndex, re.lastIndex + 400);
    const txt = new RegExp('^([^<]*)</' + m[1] + '>').exec(rest);
    if (txt) { el._text = unesc(txt[1]); el._html = txt[1]; }
    if (id && !ids[id[1]]) ids[id[1]] = el;
    order.push(el);
  }
  return {ids: ids, all: order};
}

function inlineScripts(html) {
  const out = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  if (!out.length) throw new Error('no inline script found');
  return out.join('\n;\n');
}

/* ---------- the page ---------- */
function open(file, opts) {
  opts = opts || {};
  const html = opts.html || fs.readFileSync(path.join(ROOT, file), 'utf8');
  const clock = new Clock(opts.start || START);
  const parsed = readIds(html);
  const net = {online: opts.online !== false, routes: opts.routes || {}, log: [], frameMs: 50};
  const page = {file: file, clock: clock, net: net, navs: [], frames: [], gone: false, logs: [], html: html};
  page.nowSecs = function () { return Math.floor(clock.now / 1000); };

  function answer(url) {
    const keys = Object.keys(net.routes);
    for (let i = 0; i < keys.length; i++) {
      if (url.indexOf(keys[i]) < 0) continue;
      let v = net.routes[keys[i]];
      if (typeof v === 'function') v = v(url, page);          /* a route may be a function of the page (its clock) */
      if (v === null || v === undefined) return {status: 404, text: 'not found'};
      if (typeof v === 'number') return {status: v, text: ''};
      return {status: 200, text: typeof v === 'string' ? v : JSON.stringify(v)};
    }
    return {status: 404, text: 'not found'};
  }
  function ask(url) { net.log.push({url: String(url), at: clock.now, online: net.online}); }

  function fetch(url) {
    ask(url);
    if (!net.online) return Promise.reject(new TypeError('Failed to fetch'));
    const a = answer(String(url));
    return Promise.resolve({
      ok: a.status >= 200 && a.status < 300, status: a.status,
      json: function () { try { return Promise.resolve(JSON.parse(a.text)); } catch (e) { return Promise.reject(e); } },
      text: function () { return Promise.resolve(a.text); }
    });
  }
  function XHR() { this.status = 0; this.responseText = ''; }
  XHR.prototype.open = function (m, url) { this._url = String(url); };
  XHR.prototype.setRequestHeader = function () {};
  XHR.prototype.send = function () {
    const x = this;
    ask(x._url);
    clock.set(function () {
      if (!net.online) { if (x.onerror) x.onerror(); return; }
      const a = answer(x._url);
      x.status = a.status; x.responseText = a.text;
      if (x.onload) x.onload();
    }, 1);
  };

  /* A frame opened while the network is down is the browser's own error page: the load event still fires,
     and its document cannot be read from our page (which is how the router tells). */
  function FakeFrame() { FakeEl.call(this, 'iframe'); this.ok = false; this._src = ''; }
  FakeFrame.prototype = Object.create(FakeEl.prototype);
  Object.defineProperties(FakeFrame.prototype, {
    src: {
      get: function () { return this._src; },
      set: function (v) {
        const f = this;
        f._src = String(v);
        if (f._src === 'about:blank') { f.ok = false; return; }
        page.frames.push(f);
        clock.set(function () {
          f.ok = net.online;
          if (f.onload) f.onload();
        }, net.frameMs);
      }
    },
    contentDocument: {
      get: function () {
        if (!this.ok) throw new Error('blocked a frame with origin from accessing a cross-origin frame');
        return {body: {}, location: {href: 'https://tv.test/impulse-tv/' + this._src}};
      }
    }
  });

  function nav(kind, url) {
    page.navs.push({kind: kind, url: url || '', online: net.online, at: clock.now});
    page.gone = true;
    clock.timers = [];                 /* the page is replaced: nothing of it runs again */
  }
  const search = opts.search || '';
  const location = {
    search: search, href: 'https://tv.test/impulse-tv/' + file + search,
    reload: function () { nav('reload', location.href); },
    replace: function (u) { nav('replace', String(u)); }
  };

  const byClass = {};
  const doc = {
    documentElement: new FakeEl('html'), body: new FakeEl('body'), head: new FakeEl('head'),
    fullscreenElement: null,
    getElementById: function (id) { return parsed.ids[id] || null; },
    createElement: function (tag) { return String(tag).toLowerCase() === 'iframe' ? new FakeFrame() : new FakeEl(tag); },
    createTextNode: function (t) { return {nodeType: 3, textContent: String(t)}; },
    /* '#used .u-count' -> one stand-in per selector, the same one every time, so a test can read what was set on it */
    querySelector: function (sel) { return byClass[sel] || (byClass[sel] = new FakeEl('div')); },
    /* '#wnRot .wn-slide' -> every element of the page whose class list has the last class named */
    querySelectorAll: function (sel) {
      const last = /\.([\w-]+)\s*$/.exec(String(sel).split(',')[0]);
      if (!last) return [];
      return parsed.all.filter(function (e) { return e.classList.contains(last[1]); });
    },
    addEventListener: function () {}
  };

  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor() { if (arguments.length === 0) super(clock.now); else super(...arguments); }
    static now() { return clock.now; }
  }

  const sandbox = {
    document: doc, location: location,
    console: {log: function () { page.logs.push([].slice.call(arguments).join(' ')); }, warn: function () {}, error: function () {}},
    setTimeout: function (fn, ms) { return clock.set(fn, ms, false); },
    setInterval: function (fn, ms) { return clock.set(fn, ms, true); },
    clearTimeout: function (id) { clock.clear(id); },
    clearInterval: function (id) { clock.clear(id); },
    Date: FakeDate, fetch: fetch, XMLHttpRequest: XHR, URLSearchParams: URLSearchParams,
    matchMedia: function () { return {matches: false}; },
    addEventListener: function () {}, removeEventListener: function () {},
    requestAnimationFrame: function () { return 0; },
    getComputedStyle: function () { return {fontSize: '21px'}; },
    Image: function () {},
    navigator: {userAgent: 'fake'}
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(inlineScripts(html), sandbox, {filename: file});

  page.window = sandbox;
  page.document = doc;
  page.location = location;
  page.el = function (id) {
    const e = parsed.ids[id];
    if (!e) throw new Error(file + ' has no element with id ' + id);
    return e;
  };
  page.advance = function (ms) { return clock.advance(ms); };
  page.asked = function (part, sinceMs) {          /* requests whose URL holds `part`, optionally from a time on */
    return net.log.filter(function (r) { return r.url.indexOf(part) >= 0 && (sinceMs === undefined || r.at >= sinceMs); });
  };
  return page;
}

/* ---------- a tiny test runner ---------- */
let pass = 0, fail = 0;
function check(label, ok, evidence) {
  if (ok) pass++; else fail++;
  console.log((ok ? '  ok   ' : '  FAIL ') + label +
              (ok || evidence === undefined ? '' : '   [' + (typeof evidence === 'string' ? evidence : JSON.stringify(evidence)) + ']'));
}
function group(name) { console.log(name); }
function done() {
  if (thrown.length) check('no page threw an error', false, thrown.length + ' thrown');
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exitCode = fail ? 1 : 0;
}

module.exports = {open: open, check: check, group: group, done: done, ROOT: ROOT, START: START, FakeEl: FakeEl};
