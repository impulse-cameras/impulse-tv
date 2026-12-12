/* The Whatnot board must not put stand-in listing titles on screen (review finding small-apps-8).

   Quick auctions on Whatnot are listed under a stand-in title, "$1 START - ITEM ON SCREEN #159": the item
   is held up to the camera, never typed. whatnot.json (whatnot_live_refresh.py, Whatnot Seller API) copies
   listing titles as they are, and the board copied them into the "recently won" crawl and the rotating
   panel, so customers read "$1 START - ITEM ON SCREEN #159 - $8" twelve times over.
   A row that names nothing must be left out. With none left the board uses its list of past sales
   (recent_whatnot.json), as it does when there is no fresh feed.

   Runs the real inline script of board.html in test/fake_browser.js.
     node test/test_whatnot_ticker.js [folder with the built pages] */
'use strict';
const fs = require('fs');
const path = require('path');
const fb = require('./fake_browser');
const check = fb.check, group = fb.group;
const SEC = 1000, MIN = 60 * SEC;

const RECENT = JSON.parse(fs.readFileSync(path.join(fb.ROOT, 'recent_whatnot.json'), 'utf8'));   /* the list the board ships with */
/* the twelve rows the feed held on 2026-12-01, as written */
const STAND_INS = [159, 158, 157, 156, 154, 153, 152, 146, 145, 144, 143, 142].map(function (n, i) {
  return {title: '$1 START - ITEM ON SCREEN #' + n, price: [8, 17, 1, 1, 4, 10, 1, 3, 5, 2, 9, 6][i]};
});

function open(o) {
  return fb.open('board.html', {search: '?mode=whatnot', routes: {
    'release.json': {r: 'rel1'},
    'config.json': {goal: null, whatnot: {live: true, next: '', yt: '', channel: 'x', title: 'Live gear auction'}},
    'live.json': function (url, page) { return {followers: 9536, updated: page.nowSecs(), posts: []}; },
    'recent_whatnot.json': o.recent === undefined ? RECENT : o.recent,
    'sold.json': function (url, page) { return {items: o.justSold ? o.justSold(page.nowSecs()) : []}; },
    'whatnot.json': function (url, page) {
      return {live: false, show_url: null, title: null, next: null, sold: o.sold,
              updated: page.nowSecs() - (o.feedAgeSecs || 60)};
    }
  }});
}
function crawl(p) { return p.el('wnTickIn').textContent; }
function barShown(p) { return p.el('wnTick').classList.contains('show'); }
function standIn(s) { return /ITEM ON SCREEN|\$\d+ START/i.test(s); }
/* every line the rotating "Recently won" panel shows over a few turns (it changes every 9 s) */
async function panelLines(p, turns) {
  const seen = [];
  for (let i = 0; i < turns * 3; i++) {
    await p.advance(9 * SEC);
    if (p.el('wnWin').classList.contains('on')) seen.push(p.el('wnWinV').textContent);
  }
  return seen;
}

(async function () {
  group('A fresh feed whose sold rows are all stand-in titles (what the feed held on Dec 1)');
  let p = open({sold: STAND_INS});
  await p.advance(5 * SEC);
  check('the crawl is running', barShown(p) && crawl(p).length > 0, crawl(p).slice(0, 120));
  check('no stand-in title is in the crawl', !standIn(crawl(p)), crawl(p).slice(0, 160));
  check('it shows past sales by name instead', crawl(p).indexOf(RECENT.items[0].item) >= 0 &&
        crawl(p).indexOf('RECENTLY WON ON IMPULSE WHATNOT') >= 0, crawl(p).slice(0, 160));
  let lines = await panelLines(p, 3);
  check('the rotating panel names real items too', lines.length >= 2 && !lines.some(standIn) &&
        lines[0].indexOf(RECENT.items[0].item) === 0, lines);

  group('A fresh feed with named items and stand-ins mixed');
  p = open({sold: [{title: 'Canon AE-1 Camera', price: 45}, STAND_INS[0], {title: 'Canon EOS 5D Mark III Camera #2', price: 310},
                   {title: '$1 START- ITEM ON SCREEN #158', price: 17}, {title: 'Sony FE 50mm f/1.8 Lens', price: 120}]});
  await p.advance(5 * SEC);
  check('the named items are in the crawl, with their prices',
        crawl(p).indexOf('Canon AE-1 Camera — $45') >= 0 && crawl(p).indexOf('Canon EOS 5D Mark III Camera #2 — $310') >= 0 &&
        crawl(p).indexOf('Sony FE 50mm f/1.8 Lens — $120') >= 0, crawl(p));
  check('the stand-ins are not', !standIn(crawl(p)), crawl(p));
  check('today’s named sales are used, not the old list', crawl(p).indexOf(RECENT.items[0].item) < 0, crawl(p).slice(0, 160));

  group('Other ways a row can name nothing');
  p = open({sold: [{title: 'ITEM ON SCREEN #7', price: 3}, {title: '$5 Start #3', price: 9}, {title: '#44', price: 2},
                   {title: '', price: 4}, {price: 4}, {title: '$1 START - Nikon FM2 #12', price: 85}]});
  await p.advance(5 * SEC);
  check('only the row that names an item is shown', crawl(p).indexOf('Nikon FM2') >= 0 &&
        !/ITEM ON SCREEN|\$5 Start|undefined/.test(crawl(p)) && (crawl(p).match(/—/g) || []).length === 1, crawl(p));

  group('All stand-ins and no list of past sales to fall back on');
  p = open({sold: STAND_INS, recent: null});
  await p.advance(5 * SEC);
  check('the crawl is hidden rather than showing stand-ins', !barShown(p), {shown: barShown(p), crawl: crawl(p).slice(0, 80)});
  lines = await panelLines(p, 3);
  check('and the rotating panel skips its "recently won" slide', lines.length === 0, lines);

  group('Unchanged');
  p = open({sold: [{title: 'Canon AE-1 Camera', price: 45}, {title: 'Kodak Signet 35 Camera', price: 20}]});
  await p.advance(5 * SEC);
  check('a feed of named items is shown as it is, in order',
        crawl(p).indexOf('Canon AE-1 Camera — $45') >= 0 &&
        crawl(p).indexOf('Canon AE-1 Camera') < crawl(p).indexOf('Kodak Signet 35 Camera — $20'), crawl(p));
  p = open({sold: [{title: 'Canon AE-1 Camera', price: 45}], feedAgeSecs: 20 * 60});
  await p.advance(5 * SEC);
  check('a feed older than 15 minutes is not used: past sales are shown',
        crawl(p).indexOf('Canon AE-1 Camera') < 0 && crawl(p).indexOf(RECENT.items[0].item) >= 0, crawl(p).slice(0, 160));
  p = open({sold: STAND_INS, justSold: function (now) { return [{item: 'Used Nikon FE2 Camera', price: '$120', ts: now - 600}]; }});
  await p.advance(5 * SEC);
  check('an item staff typed at the register still shows as JUST SOLD',
        crawl(p).indexOf('JUST SOLD') >= 0 && crawl(p).indexOf('Used Nikon FE2 Camera') >= 0 && !standIn(crawl(p)), crawl(p));
  await p.advance(3 * MIN);
  check('and stays after the next reads', crawl(p).indexOf('Used Nikon FE2 Camera') >= 0 && !standIn(crawl(p)), crawl(p));

  fb.done();
})();
