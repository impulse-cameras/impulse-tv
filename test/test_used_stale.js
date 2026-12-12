/* The Ember used-gear board must not show an old list as if it were current (review finding small-apps-6).

   used.json is rewritten every 15 minutes by used_gear_refresh.py and carries `updated` (epoch seconds).
   The board never looked at it: when the refresher stops, or the TV cannot reach the feed for hours, it
   went on showing the last list, prices and "N used pieces in stock" for gear that may have sold.
   Past the limit (6 hours, config.json used.maxAgeHours) the board must stop showing the list and the
   count and say something that is true either way; it must come back by itself when a fresh feed arrives.

   Runs the real inline script of board.html in test/fake_browser.js.
     node test/test_used_stale.js [folder with the built pages] */
'use strict';
const fb = require('./fake_browser');
const check = fb.check, group = fb.group;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
const T0 = Math.floor(fb.START / 1000);                 /* the fake clock's start, in the feed's unit (epoch seconds) */

const NONE = 'No used gear in stock right now — check back soon';   /* the board's line for a list that really is empty */
const OLD = 'Ask any of us about today’s used gear';                 /* its line for a list too old to trust */

function row(n) {
  return {title: 'Used Camera ' + n, handle: 'used-camera-' + n, vendor: 'Nikon', img: 'p' + n + '.jpg',
          price: String(100 + n) + '.0', gear: 'Used', qr: '<svg></svg>'};
}
/* feed.age: the feed is that many ms old at every read (a refresher that keeps running);
   feed.stamp: the feed was last written at that time, epoch seconds (a refresher that stopped); neither: no stamp */
function open(feed, search, config) {
  return fb.open('board.html', {search: search || '?mode=used', routes: {
    'release.json': {r: 'rel1'},
    'config.json': config || {goal: null, used: {secs: 8}},
    'live.json': function (url, page) { return {followers: 9536, updated: page.nowSecs(), posts: []}; },
    'used.json': function (url, page) {
      const doc = {count: feed.items.length, items: feed.items};
      if (feed.stamp !== undefined) doc.updated = feed.stamp;
      else if (feed.age !== undefined) doc.updated = page.nowSecs() - Math.round(feed.age / 1000);
      return doc;
    }
  }});
}
function view(p) {
  return {
    empty: p.el('used').classList.contains('is-empty'),
    box: p.el('uEmpty').style.display,
    words: p.el('uEmpty').textContent,
    count: p.el('uCount').textContent,
    countHidden: p.document.querySelector('#used .u-count').style.display === 'none',
    name: p.el('uName').textContent
  };
}
function showsGear(v) { return !v.empty && v.box === 'none' && /^Used Camera/.test(v.name) && !v.countHidden; }
function saysOld(v) { return v.empty && v.box === 'flex' && v.words === OLD && v.countHidden; }
function saysNone(v) { return v.empty && v.box === 'flex' && v.words === NONE && !v.countHidden; }

(async function () {
  group('A fresh feed (as it is every day)');
  let feed = {items: [row(1), row(2), row(3)], age: 10 * MIN};
  let p = open(feed);
  await p.advance(5 * SEC);
  check('the board shows the gear and the count', showsGear(view(p)) && view(p).count === '3', view(p));
  await p.advance(20 * SEC);
  check('and turns to the next piece', showsGear(view(p)) && view(p).name !== 'Used Camera 1', view(p));

  group('The refresher stopped 7 hours ago and the TV loads the board');
  p = open({items: [row(1), row(2), row(3)], age: 7 * HOUR});
  await p.advance(5 * SEC);
  check('no list and no count are shown', view(p).empty && view(p).countHidden, view(p));
  check('it does not claim there is nothing in stock', view(p).words !== NONE, view(p).words);
  check('it says to ask us', saysOld(view(p)), view(p));
  await p.advance(30 * SEC);
  check('and stays that way', saysOld(view(p)), view(p));

  group('The refresher stops while the board is up');
  feed = {items: [row(1), row(2), row(3)], stamp: T0 - 5 * 3600 - 50 * 60};   /* last written 5 h 50 min ago, and never again */
  p = open(feed);
  await p.advance(5 * SEC);
  check('under the limit the list is still shown', showsGear(view(p)), view(p));
  await p.advance(16 * MIN);                            /* now 6 h 06 min old; the board reads the feed every 5 min */
  check('past the limit the list and count are gone', saysOld(view(p)), view(p));
  feed.stamp = p.nowSecs();                             /* the refresher is back */
  feed.items = [row(4), row(5)];
  await p.advance(6 * MIN);
  check('a fresh feed brings the board back by itself', showsGear(view(p)) && view(p).count === '2', view(p));

  group('The TV loses the network for hours');
  feed = {items: [row(1), row(2), row(3)], stamp: T0 - 60};
  p = open(feed);
  await p.advance(5 * SEC);
  p.net.online = false;
  await p.advance(5 * HOUR);
  check('it keeps the list it has for the first hours', showsGear(view(p)), view(p));
  await p.advance(HOUR + 6 * MIN);
  check('past the limit the list and count are gone', saysOld(view(p)), view(p));
  check('and it never reloaded onto an error page', p.navs.length === 0, p.navs);
  p.net.online = true;
  feed.stamp = p.nowSecs();
  await p.advance(31 * SEC);                            /* the held 6-hour reload goes through now the network answers */
  check('the network is back: the page reloads itself', p.navs.length === 1 && p.navs[0].online, p.navs);

  group('The limit comes from config.json (used.maxAgeHours)');
  p = open({items: [row(1), row(2)], age: 2 * HOUR}, '?mode=used', {goal: null, used: {secs: 8, maxAgeHours: 1}});
  await p.advance(5 * SEC);
  check('a 2-hour-old feed is too old when the limit is 1 hour', saysOld(view(p)), view(p));
  p = open({items: [row(1), row(2)], age: 2 * HOUR}, '?mode=used', {goal: null, used: {secs: 8, maxAgeHours: 12}});
  await p.advance(5 * SEC);
  check('and fine when the limit is 12 hours', showsGear(view(p)), view(p));

  group('A feed with no time stamp cannot be trusted');
  p = open({items: [row(1), row(2)]});
  await p.advance(5 * SEC);
  check('it is treated as too old', saysOld(view(p)), view(p));

  group('A fresh feed with nothing in stock (unchanged)');
  feed = {items: [], age: 10 * MIN};
  p = open(feed);
  await p.advance(5 * SEC);
  check('it says there is no used gear right now, with the count', saysNone(view(p)) && view(p).count === '0', view(p));

  group('The list changes under a running board');
  feed = {items: [row(1), row(2), row(3)], age: 10 * MIN};
  p = open(feed);
  await p.advance(5 * SEC);
  feed.items = [];
  await p.advance(6 * MIN);
  check('everything sold: the board says so instead of keeping the last piece up', saysNone(view(p)), view(p));
  feed.items = [row(7)];
  await p.advance(5 * MIN);
  check('one piece comes in: it is shown', showsGear(view(p)) && view(p).name === 'Used Camera 7' && view(p).count === '1', view(p));

  group('The feed turns too old in the 450 ms while one piece fades out for the next');
  /* Every turn fades the piece out and picks the next one 450 ms later. A read that emptied the list in
     between left the board unable to draw again: after a fresh feed it sat on the piece from before. */
  feed = {items: [row(1), row(2), row(3)], stamp: T0 + 300 - 6 * 3600};   /* last written 5 h 55 min ago: exactly 6 h old at the 5-minute read */
  p = open(feed, '?mode=used', {goal: null, used: {secs: 7.495}});       /* the 40th turn starts at 299.8 s, 200 ms before that read */
  await p.advance(1);                                   /* the first read lands here, so the turns start at 1 ms + n x 7.495 s */
  await p.advance(299900 - 1);                          /* 299.9 s */
  check('a piece is fading out when the 5-minute read is due',
        showsGear(view(p)) && p.el('uStage').classList.contains('out'), p.el('uStage').className);
  await p.advance(2 * SEC);
  check('the feed is too old now: the board says to ask us', saysOld(view(p)), view(p));
  check('and that line is not left faded out', !p.el('uStage').classList.contains('out'), p.el('uStage').className);
  feed.stamp = p.nowSecs();                             /* the refresher is back, with other pieces */
  feed.items = [row(4), row(5), row(6)];
  await p.advance(5 * MIN);
  const back = view(p);
  check('a fresh feed brings the board back with the new pieces',
        showsGear(back) && /^Used Camera [456]$/.test(back.name) && back.count === '3', back);
  await p.advance(20 * SEC);
  check('and it goes on turning', showsGear(view(p)) && /^Used Camera [456]$/.test(view(p).name) && view(p).name !== back.name, view(p));

  group('The Black Friday address (?mode=used&bf=1) follows the same rule');
  p = open({items: [row(1), row(2)], age: 7 * HOUR}, '?mode=used&bf=1');
  await p.advance(5 * SEC);
  check('an old feed says to ask us', saysOld(view(p)), view(p));

  fb.done();
})();
