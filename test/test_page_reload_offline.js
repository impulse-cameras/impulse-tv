/* The pages inside the router (index.html, board.html) must not reload themselves while the network is
   down either (review finding small-apps-3).

   Each page reloads itself on a timer (index.html every 3 hours and when the video never starts, board.html
   every 6 hours). With no network that reload puts the browser's "no internet" page in the frame, the router
   then fails to reopen it, and the whole screen ends on an error page. The pages must ask whether the network
   answers first, keep what is on screen when it does not, and ask again.

   Runs the real inline script of each page in test/fake_browser.js.
     node test/test_page_reload_offline.js [folder with the built pages] */
'use strict';
const fb = require('./fake_browser');
const check = fb.check, group = fb.group;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;

function boardRoutes() {
  return {
    'release.json': {r: 'rel1'},
    'config.json': {goal: null, used: {secs: 8}},
    'used.json': function (url, page) {
      return {count: 2, updated: page.nowSecs(), items: [
        {title: 'Used Nikon D80 Camera', handle: 'used-nikon-d80', vendor: 'Nikon', img: 'a.jpg', price: '34.0', gear: 'Used', qr: '<svg></svg>'},
        {title: 'Used Canon EOS 40D Camera', handle: 'used-canon-40d', vendor: 'Canon', img: 'b.jpg', price: '65.0', gear: 'Used', qr: '<svg></svg>'}]};
    },
    'live.json': function (url, page) { return {followers: 9536, updated: page.nowSecs(), posts: []}; }
  };
}

(async function () {
  group('index.html: the video never started and the network is down (60 s watchdog)');
  let p = fb.open('index.html', {search: '?v=sony', routes: {'release.json': {r: 'rel1'}}, online: false});
  await p.advance(61 * SEC);
  check('no reload while the network is down', p.navs.length === 0, p.navs);
  let t = p.clock.now;
  await p.advance(10 * MIN);
  check('still none ten minutes on', p.navs.length === 0, p.navs);
  check('it keeps asking whether the network is back', p.asked('release.json', t).length >= 10, p.asked('release.json', t).length);
  p.net.online = true;
  await p.advance(31 * SEC);
  check('reloads once the network answers', p.navs.length === 1 && p.navs[0].online && p.navs[0].kind === 'reload', p.navs);

  group('index.html: the timed reload lands in an outage');
  p = fb.open('index.html', {search: '?v=sony&reload=5', routes: {'release.json': {r: 'rel1'}}});
  p.window.YT = {PlayerState: {PLAYING: 1, ENDED: 0}, Player: function () { this.getPlayerState = function () { return 1; }; }};
  p.window.onYouTubeIframeAPIReady();                    /* a player that is playing: the 60 s watchdog stays quiet */
  await p.advance(4 * MIN);
  check('nothing reloads a playing page early', p.navs.length === 0, p.navs);
  p.net.online = false;
  await p.advance(10 * MIN);
  check('no reload while the network is down', p.navs.length === 0, p.navs);
  p.net.online = true;
  await p.advance(31 * SEC);
  check('reloads once the network answers', p.navs.length === 1 && p.navs[0].online, p.navs);

  group('index.html: unchanged while the network is up');
  p = fb.open('index.html', {search: '?v=sony&reload=5', routes: {'release.json': {r: 'rel1'}}});
  p.window.YT = {PlayerState: {PLAYING: 1, ENDED: 0}, Player: function () { this.getPlayerState = function () { return 1; }; }};
  p.window.onYouTubeIframeAPIReady();
  await p.advance(5 * MIN - SEC);
  check('no timed reload before its time', p.navs.length === 0, p.navs);
  await p.advance(3 * SEC);
  check('the timed reload still happens on time', p.navs.length === 1 && p.navs[0].online, p.navs);
  p = fb.open('index.html', {search: '?v=sony', routes: {'release.json': {r: 'rel1'}}});
  await p.advance(62 * SEC);
  check('a video that never starts still reloads the page', p.navs.length === 1 && p.navs[0].online, p.navs);

  group('board.html: the 6-hour reload lands in an outage');
  p = fb.open('board.html', {search: '?mode=used', routes: boardRoutes()});
  await p.advance(6 * HOUR - MIN);
  check('no reload before its time', p.navs.length === 0, p.navs);
  check('the board is showing used gear', /^Used /.test(p.el('uName').textContent), p.el('uName').textContent);
  p.net.online = false;
  await p.advance(11 * MIN);
  check('no reload while the network is down', p.navs.length === 0, p.navs);
  check('the board keeps what it had', /^Used /.test(p.el('uName').textContent), p.el('uName').textContent);
  p.net.online = true;
  await p.advance(31 * SEC);
  check('reloads once the network answers', p.navs.length === 1 && p.navs[0].online && p.navs[0].kind === 'reload', p.navs);

  group('board.html: unchanged while the network is up');
  p = fb.open('board.html', {search: '?mode=used', routes: boardRoutes()});
  await p.advance(6 * HOUR + 3 * SEC);
  check('the 6-hour reload still happens on time', p.navs.length === 1 && p.navs[0].online, p.navs);

  fb.done();
})();
