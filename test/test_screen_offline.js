/* screen.html must never reload itself while the network is down (review finding small-apps-3).

   A reload with no network swaps the router for the browser's own "no internet" page. The router script is
   gone with it, so nothing tries again when the connection returns: the TV sits on an error page until
   someone picks up the remote. The router must keep what is on screen, ask again, and reload (or, on a
   fullscreen screen, just open its pages again) once the network answers.

   Runs the real inline script of screen.html in test/fake_browser.js.
     node test/test_screen_offline.js [folder with the built pages] */
'use strict';
const fb = require('./fake_browser');
const check = fb.check, group = fb.group;

function routes(p) {
  return {
    'release.json': function () { return {r: p.release}; },
    'whatnot.json': function (url, page) { return {live: false, updated: page.nowSecs(), next: null, title: null, sold: []}; },
    'config.json': {goal: null, whatnot: {live: true}}
  };
}
function open(search) {
  const p = {release: 'rel1'};
  p.page = fb.open('screen.html', {search: search, routes: routes(p)});
  return p;
}
function state(p) { return p.page.window.__screen.state(); }
function shown(p) { return p.page.frames.filter(function (f) { return f.className === 'f on' && f.parentNode; }); }
const SEC = 1000, MIN = 60 * SEC;

(async function () {
  group('Register 1: the network drops across a scene change');
  let p = open('?s=register-1&t=60&reload=0');
  await p.page.advance(10 * SEC);
  check('boots on the first board', state(p).scene === 'milestone', state(p));
  p.page.net.online = false;
  let t0 = p.page.clock.now;
  await p.page.advance(3 * MIN);                       /* the next board is due at 60 s and fails every try */
  check('no reload while the network is down', p.page.navs.length === 0, p.page.navs);
  check('the board that was up is still up', state(p).scene === 'milestone' && shown(p).length === 1 && shown(p)[0].ok,
        {state: state(p), shown: shown(p).length});
  await p.page.advance(10 * MIN);
  check('still no reload ten minutes on', p.page.navs.length === 0, p.page.navs);
  let asks = p.page.asked('release.json', t0 + 3 * MIN).length;
  check('it keeps asking whether the network is back', asks >= 10, asks + ' asks in 10 min');
  p.page.net.online = true;
  await p.page.advance(45 * SEC);
  check('reloads once the network answers', p.page.navs.length === 1 && p.page.navs[0].online, p.page.navs);
  check('to its own address with a fresh cb', p.page.navs.length === 1 && p.page.navs[0].kind === 'replace' &&
        /screen\.html\?s=register-1&t=60&reload=0&cb=\d+$/.test(p.page.navs[0].url), p.page.navs);

  group('Register 1 in fullscreen (fs=1): same outage, and a reload would drop fullscreen');
  p = open('?s=register-1&t=60&fs=1');
  await p.page.advance(10 * SEC);
  p.page.net.online = false;
  await p.page.advance(13 * MIN);
  check('no reload while the network is down', p.page.navs.length === 0, p.page.navs);
  check('the board that was up is still up', state(p).scene === 'milestone' && shown(p).length === 1, state(p));
  p.page.net.online = true;
  let before = p.page.frames.length;
  await p.page.advance(45 * SEC);
  check('no reload when it returns either', p.page.navs.length === 0, p.page.navs);
  check('it opens its pages again instead', p.page.frames.length > before && shown(p).length === 1 && shown(p)[0].ok &&
        state(p).scene === 'milestone', {frames: p.page.frames.length - before, state: state(p)});
  await p.page.advance(70 * SEC);
  check('and the rotation carries on', state(p).scene === 'play', state(p));
  await p.page.advance(60 * SEC);
  check('to the board after that', state(p).scene === 'wall' && p.page.navs.length === 0, state(p));

  group('Ember: the timed reload lands in an outage');
  p = open('?s=ember&reload=1');                       /* reload=1: one minute, to keep the test short */
  await p.page.advance(30 * SEC);
  p.page.net.online = false;
  await p.page.advance(5 * MIN);
  check('no reload while the network is down', p.page.navs.length === 0, p.page.navs);
  check('the used board is still up', state(p).scene === 'used' && shown(p).length === 1 && shown(p)[0].ok, state(p));
  p.page.net.online = true;
  await p.page.advance(45 * SEC);
  check('reloads once the network answers', p.page.navs.length === 1 && p.page.navs[0].online, p.page.navs);

  group('Ember: the page inside went away during an outage (the watchdog path)');
  p = open('?s=ember&reload=0');
  await p.page.advance(30 * SEC);
  p.page.net.online = false;
  shown(p)[0].ok = false;                              /* the page in the frame reloaded itself into an error page */
  await p.page.advance(10 * MIN);
  check('no reload while the network is down', p.page.navs.length === 0, p.page.navs);
  p.page.net.online = true;
  await p.page.advance(45 * SEC);
  check('reloads once the network answers', p.page.navs.length === 1 && p.page.navs[0].online, p.page.navs);

  group('Showroom 1 in fullscreen (fs=1): the vendor page went away during an outage');
  p = open('?s=showroom-1&fs=1');
  await p.page.advance(30 * SEC);
  check('boots on the vendor page', shown(p).length === 1 && /^index\.html\?v=/.test(shown(p)[0].src), state(p));
  p.page.net.online = false;
  shown(p)[0].ok = false;
  await p.page.advance(10 * MIN);
  check('no reload while the network is down', p.page.navs.length === 0, p.page.navs);
  p.page.net.online = true;
  await p.page.advance(45 * SEC);
  check('no reload when it returns either', p.page.navs.length === 0, p.page.navs);
  check('the vendor page is opened again', shown(p).length === 1 && shown(p)[0].ok, {shown: shown(p).length});
  await p.page.advance(5 * MIN);
  check('and it stays up, still no reload', p.page.navs.length === 0 && shown(p).length === 1 && shown(p)[0].ok, p.page.navs);

  group('Unchanged while the network is up');
  p = open('?s=ember&reload=1');
  await p.page.advance(59 * SEC);
  check('no timed reload before its time', p.page.navs.length === 0, p.page.navs);
  await p.page.advance(3 * SEC);
  check('the timed reload still happens on time', p.page.navs.length === 1 && p.page.navs[0].online, p.page.navs);
  p = open('?s=ember&reload=0&rel=5');
  await p.page.advance(8 * SEC);
  p.release = 'rel2';
  await p.page.advance(7 * SEC);
  check('a new release still reloads the router', p.page.navs.length === 1 && p.page.navs[0].online, p.page.navs);
  p = open('?s=register-1&t=60&fs=1&rel=5');
  await p.page.advance(8 * SEC);
  p.release = 'rel2';
  await p.page.advance(7 * SEC);
  check('a new release on a fullscreen screen reopens the page, no reload',
        p.page.navs.length === 0 && state(p).release === 'rel2' && /r=rel2/.test(shown(p)[0].src),
        {navs: p.page.navs, state: state(p)});

  fb.done();
})();
