// End-to-end test of image readers (one picture per page, an arrow to the next page, as manga and
// gallery readers are), recognised automatically:
//   - a reader with a counter ("1 of 5") and two bars, captured on its first page, where "First" and
//     "Previous" are invisible placeholders: every page's picture saved (one of them lazy-loaded),
//     the tab never leaving its page; offline, each page shows its own bars (First / Previous from
//     page 2, no Next / Last on the last), the picture, Next, Previous, First, Last and the arrow
//     keys step through the pictures, the counter follows, and the counter's button opens the
//     site's "Jump to page" window, recorded during the capture (Jump, Cancel, Escape), with no
//     network request;
//   - a reader without a counter: it ends where a page has no link to the next one;
//   - a blog's pagination (no main picture): not taken for a reader, its other pages not read;
//   - the reader's site answering "too many requests" (429) once: the page is asked again;
//   - a reader that turns its pages in place (one address, a list "Page 1…6" and Next / Prev
//     without links, the site's script loading each picture), captured on page 3: every picture
//     recorded by turning the pages, the reader put back on page 3; offline, Next, Prev, the list
//     and the arrow keys step through them, the list follows;
//   - right to left: the reader turning its pages in place above has Next left of Prev, so in its
//     copy the Left arrow goes on; the same reader with Prev left of Next stays left to right; a
//     link-based right-to-left reader (Next left of Previous), a first page with only an arrow on
//     Next, a mirrored Hebrew site (also with arrow characters the browser mirrors) and an Arabic
//     site whose reader is kept left to right; unclear ones (no arrows, stacked controls, bars
//     that disagree) stay left to right; offline, the arrow keys and the buttons of each;
//   - a picture that only goes on (a link around it, or the site's click handler): no
//     "pictureSides", and in the copy a click anywhere on it still goes on;
//   - a picture that splits, one half on and the other back: in the in-place reader (both ways
//     round), and in link-based readers whose own script turns the page (client-side routing or a
//     new address, the picture in a link or not): "pictureSides" is written, the capture leaving
//     the tab on its page, with the same history and no frame; in the copy the side clicked says
//     which way (mirrored right to left), nothing before the first page or after the last, Enter on
//     the link goes on, the buttons are not halved;
//   - unclear ones (a half that does nothing, a site that refuses to be framed, halves that
//     contradict the controls): no "pictureSides";
//   - a single-page app that changed its address without reloading, with a relative stylesheet
//     link written for the first address: the stylesheet is saved from where it was loaded.
// Exit code 1 if any check fails.
// Usage: node sequence.mjs [path-to-extension]   (default: ../page-snapshot-extension)
//
// Like library.mjs, it loads a copy of the extension with the test site as a host permission and
// drives popup.html in its own window (popup.mjs).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openPopupWindow, popupTargets } from './popup.mjs';

const extensionPath = path.resolve(process.argv[2] || '../page-snapshot-extension');
const picture = (label, colour) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="${colour}"/><text x="40" y="400" font-size="60" fill="#fff">${label}</text></svg>`;
const COLOURS = ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'];
const shell = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:16px sans-serif;background:#111;color:#eee} nav{padding:8px;text-align:center} nav a{color:#eee;margin:0 8px} #image-container img{display:block;margin:auto;width:600px;height:800px}</style></head><body>${body}</body></html>`;

// A reader with a counter: /g/7/<n>/, five pages; page 3's picture is lazy-loaded. Two bars, as
// the site draws them: on page 1, First and Previous are invisible placeholders; on the last, no
// Next or Last. The counter is a button whose script builds a "Jump to Page" window.
const bar = (n) => `<div class="reader-pagination">${n > 1 ? `<a class="first" href="/g/7/1/">«</a><a class="previous" href="/g/7/${n - 1}/">‹</a>` : '<span class="first invisible">«</span><span class="previous invisible">‹</span>'}
<button class="page-number" aria-label="Jump to page"><span class="current">${n}</span> of <span class="num-pages">5</span></button>
${n < 5 ? `<a class="next" href="/g/7/${n + 1}/">›</a><a class="last" href="/g/7/5/">»</a>` : '<span class="next invisible">›</span><span class="last invisible">»</span>'}</div>`;
const reader = (n) => shell(`Story — page ${n}`, `
<style>.invisible{visibility:hidden} #app.theme-dark{--box:#2b2b2b} .jump-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.6)} .jump-box{background:var(--box);padding:16px;margin:200px auto;width:260px}</style>
<div id="app" class="theme-dark">
<nav id="top-nav">${bar(n)}</nav>
<section id="image-container">${n < 5 ? `<a href="/g/7/${n + 1}/">` : ''}${n === 3 ? '<img src="/img/blank.svg" data-src="/img/7/3.svg" alt="">' : `<img src="/img/7/${n}.svg" alt="">`}${n < 5 ? '</a>' : ''}</section>
<nav id="bottom-nav">${bar(n)}</nav>
</div>
<script>
document.addEventListener('click', (event) => {
  if (!event.target.closest('.page-number')) return;
  const w = document.createElement('div');
  w.className = 'jump-backdrop';
  w.innerHTML = '<div class="jump-box"><h2>Jump to Page</h2><input type="number" value="${n}"><button class="go">Jump</button><button class="cancel">Cancel</button></div>';
  document.getElementById('app').append(w); // inside the app, whose theme gives it its colours
  const shut = () => w.remove();
  w.querySelector('.cancel').onclick = shut;
  w.querySelector('.go').onclick = () => { location.href = '/g/7/' + w.querySelector('input').value + '/'; };
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { shut(); document.removeEventListener('keydown', esc); } });
});
</script>`);
// A reader without a counter: /r/<n>/, three pages, the picture linking on.
const plain = (n) => shell(`Comic ${n}`, `<section id="image-container">${n < 3 ? `<a href="/r/${n + 1}/">` : ''}<img src="/img/r/${n}.svg" alt="">${n < 3 ? '</a>' : ''}</section>`);
// A blog's pagination: text, small pictures, "next page" links.
const blog = (n) => shell(`Blog ${n}`, `<article><h1>Posts, page ${n}</h1><p>Some text.</p><img src="/img/blank.svg" width="40" height="40" alt=""></article><nav><a href="/blog/page/${n + 1}/">Next page ›</a></nav>`);

// A reader that turns its pages in place: one address, a list of pages, Next / Prev with no link,
// greyed out (li.disabled) on the first and the last page, Prev's arrow white only when it works; a click on the picture turns the page;
// Fit ↕ / Fit ↔ switch the picture's class (and the active button); a link to the gallery's other
// page sits in the same bar. Full Spread shows two pages at a time (a second picture and another
// list, "Pages 2-3"; an address with "-" (#2-3, #1-) opens it so), Single Page one at a time again.
const inPlace = shell('Reader', `
<style>#comicImages.fitVertical img{height:700px;width:auto} #comicImages.fitHorizontal img{width:900px;height:auto} li.active a{font-weight:bold} li.disabled a{opacity:.4} .hidden{display:none}</style>
<nav><ul id="bar"><li><a href="/g/info/" id="info">Gallery Info</a></li>
<li id="next-li"><a id="nextPanel">Next</a></li> <li id="prev-li"><a id="prevPanel">Prev <i id="prev-icon" class="icon-chevron-right"></i></a></li>
<li id="fitv-li" class="active"><a id="fitVertical">Fit ↕</a></li> <li id="fith-li"><a id="fitHorizontal">Fit ↔</a></li>
<li id="spread-li"><a id="fullSpread">Full Spread</a></li> <li id="single-li"><a id="singlePage">Single Page</a></li>
<li id="single-sel-li"><select id="single-page-select">${[1, 2, 3, 4, 5, 6].map((k) => `<option value="${k}">Page ${k}</option>`).join('')}</select></li>
<li id="two-sel-li"><select id="two-page-select"><option value="1-">Page 1</option><option value="2-3">Pages 2-3</option><option value="4-5">Pages 4-5</option><option value="6-">Page 6</option></select></li></ul></nav>
<div id="comicImages" class="fitVertical"><picture><img class="lillie" alt=""></picture></div>
<script>
const select = document.getElementById('single-page-select');
const two = document.getElementById('two-page-select');
let spread = location.hash.includes('-');
let page = 1;
const show = (k) => {
  page = k = Math.max(1, Math.min(6, k));
  select.value = String(k);
  two.value = Array.from(two.options).find((o) => o.value.split('-').map(Number).includes(k)).value;
  location.hash = spread ? two.value : String(k);
  document.getElementById('prev-li').className = k === 1 ? 'disabled' : '';
  document.getElementById('prev-icon').className = k === 1 ? 'icon-chevron-right' : 'icon-chevron-right icon-white';
  document.getElementById('next-li').className = k === 6 ? 'disabled' : '';
  document.getElementById('spread-li').className = spread ? 'hidden' : '';
  document.getElementById('single-li').className = spread ? '' : 'hidden';
  document.getElementById('single-sel-li').className = spread ? 'hidden' : '';
  document.getElementById('two-sel-li').className = spread ? '' : 'hidden';
  const pages = spread ? two.value.split('-').filter(Boolean).map(Number) : [k];
  setTimeout(() => {
    const holder = document.querySelector('#comicImages picture');
    while (holder.children.length < pages.length) holder.append(document.createElement('img'));
    while (holder.children.length > pages.length) holder.lastElementChild.remove();
    pages.forEach((p, i) => { holder.children[i].src = '/img/h/' + p + '.svg'; });
  }, 150);
};
select.addEventListener('change', () => show(Number(select.value)));
two.addEventListener('change', () => show(Number(two.value.split('-')[0])));
document.getElementById('nextPanel').onclick = () => show(page + 1);
document.getElementById('prevPanel').onclick = () => show(page - 1);
document.getElementById('comicImages').onclick = () => show(page + 1);
const fit = (mode) => {
  document.getElementById('comicImages').className = mode;
  document.getElementById('fitv-li').className = mode === 'fitVertical' ? 'active' : '';
  document.getElementById('fith-li').className = mode === 'fitHorizontal' ? 'active' : '';
};
document.getElementById('fitVertical').onclick = () => fit('fitVertical');
document.getElementById('fitHorizontal').onclick = () => fit('fitHorizontal');
document.getElementById('fullSpread').onclick = () => { spread = true; show(page); };
document.getElementById('singlePage').onclick = () => { spread = false; show(page); };
show(parseInt(location.hash.slice(1), 10) || 1);
</script>`);
// The same reader left to right: Prev stands before Next, and their arrows point outwards.
const inPlaceLtr = inPlace.replace(/(<li id="next-li">.*?<\/li>) (<li id="prev-li">.*?<\/li>)/, '$2 $1').replaceAll('icon-chevron-right', 'icon-chevron-left');

// The same reader with a click on the picture doing nothing.
const inPlaceStill = inPlace.replace("document.getElementById('comicImages').onclick = () => show(page + 1);", '');

// Link-based readers of four pages at /d/<name>/<n>/, the picture linking on, each with its own
// controls, to tell which way they read. `controls(next, prev, n)` gets the two addresses (null
// where there is no such page).
const link = (href, label, extra = '') => (href ? `<a href="${href}" ${extra}>${label}</a>` : '');
const row = (items, extra = '') => `<nav ${extra} style="display:flex;justify-content:center;gap:40px">${items.join('')}</nav>`;
const readers = {
  // Next left of Previous.
  manga: { expect: 'rtl', start: 2, controls: (next, prev) => row([link(next, 'Next', 'id="go-next"'), link(prev, 'Prev', 'id="go-prev"')]) },
  // A first page: only Next, its arrow pointing left.
  arrow: { expect: 'rtl', controls: (next, prev) => row([link(next, '←', 'id="go-next"'), link(prev, '→', 'id="go-prev"')]) },
  // A first page with only Next, its icon (by class name) pointing left.
  icon: { expect: 'rtl', controls: (next, prev) => row([link(next, '<i class="fa fa-chevron-left">Next</i>', 'id="go-next"'), link(prev, 'Prev', 'id="go-prev"')]) },
  // A mirrored Hebrew site: Previous comes first in the page, so Next is drawn on the left.
  hebrew: { expect: 'rtl', start: 2, dir: 'rtl', lang: 'he', controls: (next, prev) => row([link(prev, 'הקודם', 'id="go-prev"'), link(next, 'הבא', 'id="go-next"')]) },
  // The same, on its first page: "›" in right-to-left text is drawn as "‹".
  mirrored: { expect: 'rtl', dir: 'rtl', lang: 'he', controls: (next, prev) => row([link(prev, '‹', 'id="go-prev"'), link(next, '›', 'id="go-next"')]) },
  // An Arabic site that keeps its reader's bar left to right: Next on the right.
  arabic: { expect: 'ltr', start: 2, dir: 'rtl', lang: 'ar', controls: (next, prev) => row([link(prev, 'السابق', 'id="go-prev"'), link(next, 'التالي', 'id="go-next"')], 'dir="ltr"') },
  // Unclear: a right-to-left page whose only Next has no arrow.
  plain: { expect: 'ltr', dir: 'rtl', lang: 'ar', controls: (next, prev) => row([link(next, 'التالي', 'id="go-next"'), link(prev, 'السابق', 'id="go-prev"')]) },
  // Unclear: Next above Previous.
  stacked: { expect: 'ltr', start: 2, controls: (next, prev) => `<p>${link(next, 'Next', 'id="go-next"')}</p><p>${link(prev, 'Prev', 'id="go-prev"')}</p>` },
  // Unclear: the two bars disagree.
  bars: { expect: 'ltr', start: 2, controls: (next, prev) => row([link(next, 'Next', 'id="go-next"'), link(prev, 'Prev', 'id="go-prev"')]) + row([link(prev, 'Prev'), link(next, 'Next')]) },
  // The picture links nowhere: a counter says it is a reader, and a click on it turns no page.
  unlinked: { expect: 'ltr', start: 2, unlinked: true, controls: (next, prev, n) => row([link(prev, 'Prev', 'id="go-prev"'), `<span>${n} of 4</span>`, link(next, 'Next', 'id="go-next"')]) },
  // Page numbers run left to right, the arrows right to left: the arrows say which way it reads.
  numbers: { expect: 'rtl', start: 2, controls: (next, prev, n) => row([link(next, '‹', 'id="go-next"'), link(prev, '1'), `<b>${n}</b>`, link(next, '3'), link(prev, '›', 'id="go-prev"')]) },
};
const directed = (name, n) => {
  const { controls, dir = 'ltr', lang = 'en', unlinked = false } = readers[name];
  const image = `<img src="/img/d/${n}.svg" alt="">`;
  const next = n < 4 ? `/d/${name}/${n + 1}/` : null;
  const prev = n > 1 ? `/d/${name}/${n - 1}/` : null;
  return shell(`Directed ${name} ${n}`, `<section id="image-container">${next && !unlinked ? link(next, image) : image}</section>${controls(next, prev, n)}`)
    .replace('<html>', `<html dir="${dir}" lang="${lang}">`);
};
// Readers of five pages at /s/<name>/<n>/ whose own script answers a click on the picture, as a
// server-rendered app with a client-side router does: the picture sits in one link to the next
// page, labelled neutrally. `click` is that script's handler; `left` says which half was clicked.
const splitters = {
  split: { sides: true, click: 'event.preventDefault(); go(left ? n - 1 : n + 1);' },
  // Read right to left, with no control that says so: only its halves do.
  splitRtl: { sides: true, rtl: true, start: 3, click: 'event.preventDefault(); go(left ? n + 1 : n - 1);' },
  // No router: the left half sets the address; the right half is the link itself.
  splitHref: { sides: true, click: 'if (left && n > 1) { event.preventDefault(); location.href = address(n - 1); }' },
  // The picture in no link, a counter saying it is a reader.
  bare: { sides: true, bare: true, click: 'const to = left ? n - 1 : n + 1; if (to >= 1 && to <= 5) location.href = address(to);' },
  always: { sides: false, click: 'event.preventDefault(); go(n + 1);' },
  // Unclear: the left half does not turn the page (it would open a menu).
  menu: { sides: false, click: 'event.preventDefault(); if (!left) go(n + 1);' },
  // Its left half goes back in the browser's history: in the frame that must not move the tab.
  viaBack: { sides: false, click: 'event.preventDefault(); if (left) history.back(); else go(n + 1);' },
  // Cannot be tried: it refuses to be shown in a frame.
  framed: { sides: false, headers: { 'x-frame-options': 'DENY' }, click: 'event.preventDefault(); go(left ? n - 1 : n + 1);' },
  // The controls say right to left, the halves left to right.
  conflict: { sides: false, rtl: true, start: 2, controls: true, click: 'event.preventDefault(); go(left ? n - 1 : n + 1);' },
};
const splitter = (name, n) => {
  const { click, bare = false, controls = false } = splitters[name];
  const address = (k) => `/s/${name}/${k}/`;
  const image = `<img src="/img/h/${n}.svg" alt="">`;
  const next = n < 5 ? address(n + 1) : null;
  const prev = n > 1 ? address(n - 1) : null;
  const nav = bare ? row([link(prev, 'Prev'), link(next, 'Next')]) : controls ? row([link(next, 'Next'), link(prev, 'Prev')]) : '';
  return shell(`Split ${name} ${n}`, `<p><span id="count">${n} of 5</span></p>
<section id="image-container">${!bare && next ? `<a href="${next}" aria-label="Click to navigate">${image}</a>` : image}</section>${nav}
<script>
let n = ${n};
const address = (k) => '/s/${name}/' + k + '/';
const picture = document.querySelector('#image-container img');
const anchor = picture.closest('a');
const render = () => {
  picture.src = '/img/h/' + n + '.svg';
  anchor?.setAttribute('href', address(Math.min(5, n + 1)));
  document.getElementById('count').textContent = n + ' of 5';
};
const go = (k) => { if (k < 1 || k > 5) return; n = k; history.pushState({}, '', address(k)); render(); };
addEventListener('popstate', () => { n = Number(location.pathname.split('/')[3]); render(); });
(anchor || picture).addEventListener('click', (event) => {
  const box = picture.getBoundingClientRect();
  const left = event.clientX < box.left + box.width / 2;
  ${click}
});
</script>`);
};
// The reader turning its pages in place, its picture split: right to left as it is (its Next is
// left of its Prev), and left to right.
const splitting = (html, onwardOnLeft) => html.replace("document.getElementById('comicImages').onclick = () => show(page + 1);",
  `document.getElementById('comicImages').onclick = (event) => {
  const box = event.target.getBoundingClientRect();
  show(page + (event.clientX < box.left + box.width / 2 ? ${onwardOnLeft ? 1 : -1} : ${onwardOnLeft ? -1 : 1}));
};`);
const inPlaceSplitRtl = splitting(inPlace, true);
const inPlaceSplitLtr = splitting(inPlaceLtr, false);

const asked = [];
let throttled = false; // page 4 of the reader answers 429 the first time
const spa = `<!doctype html><html><head><meta charset="utf-8"><title>App</title><link rel="stylesheet" href="assets/app.css"></head><body><h1 id="app-title">Item 3</h1><script>history.pushState(null, '', '/spa/item/3/');</script></body></html>`;
const server = http.createServer((req, res) => {
  asked.push(req.url);
  let m;
  if (req.url === '/g/7/4/' && !throttled) { throttled = true; res.statusCode = 429; res.setHeader('retry-after', '1'); return res.end('slow down'); }
  if (req.url.split('?')[0] === '/reader/9.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(inPlace); }
  if (req.url === '/reader/7.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(inPlaceStill); }
  if (req.url === '/reader/6.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(inPlaceSplitRtl); }
  if (req.url === '/reader/5.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(inPlaceSplitLtr); }
  if ((m = req.url.match(/^\/s\/(\w+)\/([1-5])\/$/)) && splitters[m[1]]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...splitters[m[1]].headers }); return res.end(splitter(m[1], Number(m[2]))); }
  if (req.url === '/reader/8.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(inPlaceLtr); }
  if ((m = req.url.match(/^\/d\/(\w+)\/([1-4])\/$/)) && readers[m[1]]) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(directed(m[1], Number(m[2]))); }
  if ((m = req.url.match(/^\/img\/d\/([1-4])\.svg$/))) { res.setHeader('content-type', 'image/svg+xml'); return res.end(picture(`Page ${m[1]}`, COLOURS[m[1] - 1])); }
  if ((m = req.url.match(/^\/img\/h\/(\d)\.svg$/))) { res.setHeader('content-type', 'image/svg+xml'); return res.end(picture(`Page ${m[1]}`, COLOURS[(m[1] - 1) % 5])); }
  if (req.url === '/spa/') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(spa); }
  if (req.url === '/spa/assets/app.css') { res.setHeader('content-type', 'text/css'); return res.end('#app-title{color:rgb(200, 30, 90)}'); }
  if ((m = req.url.match(/^\/img\/7\/(\d)\.svg$/))) { res.setHeader('content-type', 'image/svg+xml'); return res.end(picture(`Page ${m[1]}`, COLOURS[m[1] - 1])); }
  if ((m = req.url.match(/^\/img\/r\/(\d)\.svg$/))) { res.setHeader('content-type', 'image/svg+xml'); return res.end(picture(`Comic ${m[1]}`, COLOURS[m[1] - 1])); }
  if (req.url === '/img/blank.svg') { res.setHeader('content-type', 'image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  if ((m = req.url.match(/^\/g\/7\/(\d)\/$/)) && m[1] >= 1 && m[1] <= 5) return res.end(reader(Number(m[1])));
  if ((m = req.url.match(/^\/r\/(\d)\/$/)) && m[1] >= 1 && m[1] <= 3) return res.end(plain(Number(m[1])));
  if ((m = req.url.match(/^\/blog\/page\/(\d)\/$/))) return res.end(blog(Number(m[1])));
  res.statusCode = 404;
  res.end('not found');
}).listen(0);
const origin = `http://127.0.0.1:${server.address().port}`;

const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-under-test-'));
fs.cpSync(extensionPath, copy, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(copy, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*']; // stands in for activeTab on the test page
fs.writeFileSync(path.join(copy, 'manifest.json'), JSON.stringify(manifest, null, 2));
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-ext-'));
const unzipDirs = [];
const context = await chromium.launchPersistentContext(userDataDir, {
  channel: 'chromium',
  headless: true,
  acceptDownloads: true,
  viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`],
});

let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clickHalf = async (page, selector, side) => {
  const { width } = await page.locator(selector).boundingBox();
  await page.click(selector, { position: { x: width * (side === 'left' ? 0.2 : 0.8), y: 50 } });
};

try {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const extensionId = new URL(worker.url()).host;
  const tab = context.pages()[0] || await context.newPage();
  const job = () => worker.evaluate(() => chrome.storage.session.get('job').then((r) => r.job || null));

  // Opens `url` in the tab, captures it through the popup (Snapshot, Download), unzips the copy.
  const tabHistory = await context.newCDPSession(tab);
  const capture = async (url) => {
    // One page to go back to, and no more (Chrome stops counting at 50).
    await tabHistory.send('Page.resetNavigationHistory');
    await tab.goto(url);
    await tab.waitForTimeout(300);
    const entries = await tab.evaluate(() => history.length);
    // The address now (an app may have changed it), without its #fragment: tabs.query ignores it.
    await popupTargets(context, tab.url().split('#')[0]);
    const popup = await openPopupWindow(context, worker, extensionId);
    await popup.click('#snapshot');
    let j;
    for (let k = 0; k < 400 && j?.phase !== 'done' && j?.phase !== 'error'; k++, await pause(200)) j = await job();
    if (j?.phase !== 'done') throw new Error(`capture of ${url} ended in "${j?.phase}": ${JSON.stringify(j?.error)} ${JSON.stringify(j?.steps?.map((st) => [st.id, st.state, st.text?.key]))}`);
    await popup.click('#download');
    let zip;
    for (let k = 0; k < 100 && (zip?.state !== 'complete' || zip?.url?.includes(j.download?.url) === false); k++, await pause(200)) {
      [zip] = await worker.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
    }
    for (let k = 0; k < 50 && (await job()) !== null; k++) await pause(200);
    await popup.close().catch(() => {});
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-snap-'));
    unzipDirs.push(dir);
    execFileSync('unzip', ['-q', zip.filename, '-d', dir]);
    return { job: j, dir, entries };
  };

  // The JSON the copy's script replays.
  const recordedIn = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'index.html'), 'utf8').match(/<script type="application\/json" id="snap-sequence">([\s\S]*?)<\/script>/)?.[1] || 'null');

  console.log('1. A reader with a counter and two bars, captured on its page 1');
  const { job: j, dir } = await capture(`${origin}/g/7/1/`);
  check('capture finished', j?.phase === 'done', JSON.stringify(j?.error || j?.status));
  check('the popup notes the 5 pages of the reader', j.notes.some((n) => n.text.key === 'note_sequence_other' && n.text.args[0] === '5'), JSON.stringify(j.notes));
  check('the tab never left its page', tab.url() === `${origin}/g/7/1/`, tab.url());
  check('the "Jump to page" window the capture opened on the live page is closed again', !(await tab.$('.jump-backdrop')));
  check('every page of the reader was read, and every picture saved (the lazy one by its real address)', [2, 3, 4, 5].every((n) => asked.includes(`/g/7/${n}/`)) && [1, 2, 3, 4, 5].every((n) => asked.includes(`/img/7/${n}.svg`)), asked.filter((u) => u.startsWith('/g/') || u.startsWith('/img/7')).join(' '));
  check('nothing failed', j.failures.length === 0, JSON.stringify(j.failures));
  check('a page the site refused once with "too many requests" was asked again, and saved', asked.filter((u) => u === '/g/7/4/').length === 2, String(asked.filter((u) => u === '/g/7/4/').length));

  check('it reads left to right, so no "direction" is written', recordedIn(dir) && !('direction' in recordedIn(dir)), JSON.stringify(Object.keys(recordedIn(dir))));

  const snap = await context.newPage();
  const online = [];
  const errors = [];
  snap.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) online.push(r.url()); });
  snap.on('pageerror', (e) => errors.push(e.message));
  await snap.goto(`file://${path.join(dir, 'index.html')}`);
  // Which page the picture on screen is: its file's text says so.
  const showing = async () => {
    const src = await snap.$eval('#image-container img', (i) => i.getAttribute('src'));
    const text = src ? fs.readFileSync(path.join(dir, src), 'utf8').match(/Page (\d)/)?.[1] : null;
    const counter = await snap.$eval('.current', (s) => s.textContent);
    const loaded = await snap.$eval('#image-container img', (i) => i.complete && i.naturalWidth > 0);
    return { picture: Number(text), counter: Number(counter), loaded };
  };
  const at = async (n) => {
    await snap.waitForFunction(() => { const i = document.querySelector('#image-container img'); return i.complete && i.naturalWidth > 0; }, null, { timeout: 3000 }).catch(() => {});
    const s = await showing();
    return s.picture === n && s.counter === n && s.loaded;
  };
  const links = () => snap.$$eval('#top-nav a', (as) => as.map((x) => x.className).join(' '));
  check('the copy opens on page 1, as the tab was, with no First or Previous (as on the site)', await at(1) && (await links()) === 'next last', await links());
  await snap.click('#top-nav a.next');
  check('Next shows page 2, and its bar now has First and Previous', await at(2) && (await links()) === 'first previous next last', await links());
  await snap.click('#bottom-nav a.next');
  check('the bottom bar works too (page 3, the lazy-loaded picture)', await at(3), JSON.stringify(await showing()));
  await clickHalf(snap, '#image-container img', 'left');
  check('a click on the picture goes on to page 4, on its left half too: it only goes on, on the site', await at(4) && !('pictureSides' in recordedIn(dir)), JSON.stringify(await showing()));
  await snap.keyboard.press('ArrowLeft');
  check('the Left arrow key goes back to page 3', await at(3), JSON.stringify(await showing()));
  await snap.click('#top-nav a.previous');
  check('Previous goes back to page 2', await at(2), JSON.stringify(await showing()));
  await snap.click('#top-nav a.first');
  check('First goes back to page 1, whose bar has no First or Previous again', await at(1) && (await links()) === 'next last', await links());
  await snap.click('#top-nav a.last');
  check('Last goes to page 5, whose bar has no Next or Last', await at(5) && (await links()) === 'first previous', await links());
  await snap.click('#top-nav .page-number');
  const win = async () => snap.$eval('.jump-backdrop', (w) => ({ title: w.querySelector('h2')?.textContent, value: w.querySelector('input')?.value })).catch(() => null);
  const shown = await win();
  check('the counter opens the site\'s "Jump to Page" window, recorded during the capture, on the page on screen', shown?.title === 'Jump to Page' && shown.value === '5', JSON.stringify(shown));
  const boxColour = await snap.$eval('.jump-box', (b) => getComputedStyle(b).backgroundColor).catch(() => null);
  check('with its colours: it is put where the site put it, inside the app whose theme defines them', boxColour === 'rgb(43, 43, 43)', boxColour);
  await snap.fill('.jump-backdrop input', '3');
  await snap.click('.jump-backdrop .go');
  check('"Jump" goes to the page typed (3) and closes the window', await at(3) && !(await win()), JSON.stringify(await showing()));
  await snap.click('#bottom-nav .page-number');
  await snap.click('.jump-backdrop .cancel');
  check('"Cancel" closes it and stays on the page', !(await win()) && await at(3));
  await snap.click('#top-nav .page-number');
  await snap.keyboard.press('Escape');
  check('Escape closes it too', !(await win()));
  const hrefs = await snap.$$eval('nav a, #image-container a', (as) => as.map((a) => a.getAttribute('href')));
  check('no link of the reader leads to the site', hrefs.every((h) => h.startsWith('#')), hrefs.join(' '));
  check('no network requests', online.length === 0, online.join(' '));
  check('no script errors', errors.length === 0, errors.join(' | '));
  await snap.close();

  console.log('2. A reader without a counter');
  const plainRun = await capture(`${origin}/r/2/`);
  const store = recordedIn(plainRun.dir);
  check('it is recognised by its picture linking on, and ends where no page links further (3 pages)', store?.pictures?.length === 3 && store.pictures.every(Boolean) && store.start === 1, JSON.stringify(store));
  check('and no page past the end was asked for more than once', asked.filter((u) => u === '/r/4/').length <= 1);

  console.log('3. A blog\'s pagination');
  const before = asked.length;
  const blogRun = await capture(`${origin}/blog/page/1/`);
  check('it is not taken for an image reader', !fs.readFileSync(path.join(blogRun.dir, 'index.html'), 'utf8').includes('snap-sequence'));
  check('and its other pages are not read', !asked.slice(before).includes('/blog/page/2/'), asked.slice(before).join(' '));
  check('its "Next page" link still goes to the site', (await (async () => {
    const page = await context.newPage();
    await page.goto(`file://${path.join(blogRun.dir, 'index.html')}`);
    const href = await page.$eval('nav a', (a) => a.getAttribute('href'));
    await page.close();
    return href;
  })()) === `${origin}/blog/page/2/`);

  console.log('4. A reader that turns its pages in place, captured on page 3');
  const placeRun = await capture(`${origin}/reader/9.html#3`);
  const liveState = await tab.evaluate(() => ({ value: document.getElementById('single-page-select').value, src: document.querySelector('#comicImages img').getAttribute('src') }));
  check('the reader is put back on page 3 after its pages were turned', liveState.value === '3' && liveState.src === '/img/h/3.svg', JSON.stringify(liveState));
  const liveLook = await tab.evaluate(() => ({ fit: document.getElementById('comicImages').className, pictures: document.querySelectorAll('#comicImages img').length }));
  check('and back in its view mode (Fit ↕); "Full Spread", which would build a picture, was never clicked', liveLook.fit === 'fitVertical' && liveLook.pictures === 1 && !(await tab.evaluate(() => document.querySelector('[data-snap-mode]'))), JSON.stringify(liveLook));
  check('the link to the gallery\'s other page, in the same bar, was never followed', !asked.includes('/g/info/'));
  check('every picture was recorded and saved (6 pages)', placeRun.job.notes.some((n) => n.text.key === 'note_sequence_other' && n.text.args[0] === '6') && placeRun.job.failures.length === 0, JSON.stringify([placeRun.job.notes, placeRun.job.failures]));
  check('its Next stands left of its Prev: it is recorded as reading right to left', recordedIn(placeRun.dir)?.direction === 'rtl', recordedIn(placeRun.dir)?.direction);
  const place = await context.newPage();
  const placeOnline = [];
  place.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) placeOnline.push(r.url()); });
  await place.goto(`file://${path.join(placeRun.dir, 'index.html')}`);
  const placeShowing = async () => {
    await place.waitForFunction(() => { const i = document.querySelector('#comicImages img'); return i.complete && i.naturalWidth > 0; }, null, { timeout: 3000 }).catch(() => {});
    const src = await place.$eval('#comicImages img', (i) => i.getAttribute('src'));
    return { picture: Number(fs.readFileSync(path.join(placeRun.dir, src), 'utf8').match(/Page (\d)/)?.[1]), list: Number(await place.$eval('#single-page-select', (s) => s.value)) };
  };
  const placeAt = async (n) => { const s = await placeShowing(); return s.picture === n && s.list === n; };
  check('the copy opens on page 3, the list on "Page 3"', await placeAt(3), JSON.stringify(await placeShowing()));
  const greyed = () => place.evaluate(() => [document.getElementById('prev-li').className, document.getElementById('next-li').className]);
  const arrow = () => place.$eval('#prev-icon', (i) => i.className);
  check('on page 3 neither Prev nor Next is greyed out, and Prev\'s arrow is white', JSON.stringify(await greyed()) === '["",""]' && await arrow() === 'icon-chevron-right icon-white', JSON.stringify([await greyed(), await arrow()]));
  await clickHalf(place, '#comicImages img', 'left');
  await clickHalf(place, '#comicImages img', 'right');
  check('a click on either half of the picture goes on, as on the site: no "pictureSides"', await placeAt(5) && !('pictureSides' in recordedIn(placeRun.dir)), JSON.stringify(await placeShowing()));
  await place.click('#prevPanel');
  await place.click('#prevPanel');
  await place.click('#nextPanel');
  check('Next shows page 4, and the list follows', await placeAt(4), JSON.stringify(await placeShowing()));
  await place.click('#prevPanel');
  await place.click('#prevPanel');
  check('Prev twice shows page 2', await placeAt(2), JSON.stringify(await placeShowing()));
  await place.selectOption('#single-page-select', '6');
  check('choosing "Page 6" in the list shows it, with Next greyed out (the last page)', await placeAt(6) && JSON.stringify(await greyed()) === '["","disabled"]', JSON.stringify(await greyed()));
  await place.selectOption('#single-page-select', '1');
  check('on page 1 Prev is greyed out, its arrow too, as on the site', await placeAt(1) && JSON.stringify(await greyed()) === '["disabled",""]' && await arrow() === 'icon-chevron-right', JSON.stringify([await greyed(), await arrow()]));
  await place.selectOption('#single-page-select', '2');
  check('on page 2 Prev\'s arrow is white again', await arrow() === 'icon-chevron-right icon-white', await arrow());
  await place.selectOption('#single-page-select', '6');
  await place.keyboard.press('ArrowRight');
  check('right to left: the Right arrow key goes back to page 5', await placeAt(5), JSON.stringify(await placeShowing()));
  await place.keyboard.press('ArrowRight');
  await place.keyboard.press('ArrowLeft');
  check('and the Left arrow key goes on, from page 4 to page 5', await placeAt(5), JSON.stringify(await placeShowing()));
  const look = () => place.evaluate(() => ({ fit: document.getElementById('comicImages').className, v: document.getElementById('fitv-li').className, h: document.getElementById('fith-li').className, width: Math.round(document.querySelector('#comicImages img').getBoundingClientRect().width) }));
  await place.click('#fitHorizontal');
  const wide = await look();
  check('Fit ↔ fits the picture to the width, and its button is the active one', wide.fit === 'fitHorizontal' && wide.h === 'active' && wide.v === '' && wide.width === 900, JSON.stringify(wide));
  await place.click('#fitVertical');
  const tall = await look();
  check('Fit ↕ puts it back', tall.fit === 'fitVertical' && tall.v === 'active' && tall.h === '' && tall.width === 525, JSON.stringify(tall));
  check('no network requests', placeOnline.length === 0, placeOnline.join(' '));
  await place.close();

  console.log('4b. The same reader left showing two pages at a time, captured on its page 1');
  // Another address (a query), so the tab loads the page again rather than only changing its #fragment.
  const spreadRun = await capture(`${origin}/reader/9.html?spread#1-`);
  await tab.waitForTimeout(400);
  const spreadLive = await tab.evaluate(() => ({ list: document.getElementById('two-page-select').value, shown: !document.getElementById('two-sel-li').classList.contains('hidden'), pictures: Array.from(document.querySelectorAll('#comicImages img'), (i) => i.getAttribute('src')) }));
  check('the reader is put back showing two pages, on page 1', spreadLive.shown && spreadLive.list === '1-' && JSON.stringify(spreadLive.pictures) === '["/img/h/1.svg"]', JSON.stringify(spreadLive));
  check('every page was recorded one at a time (6 pages)', spreadRun.job.notes.some((n) => n.text.key === 'note_sequence_other' && n.text.args[0] === '6') && spreadRun.job.failures.length === 0, JSON.stringify([spreadRun.job.notes, spreadRun.job.failures]));
  const spreadCopy = await context.newPage();
  await spreadCopy.goto(`file://${path.join(spreadRun.dir, 'index.html')}`);
  const copyPage = async () => {
    await spreadCopy.waitForTimeout(200);
    const src = await spreadCopy.$eval('#comicImages img', (i) => i.getAttribute('src'));
    return { picture: Number(fs.readFileSync(path.join(spreadRun.dir, src), 'utf8').match(/Page (\d)/)?.[1]), list: Number(await spreadCopy.$eval('#single-page-select', (el) => el.value)), visible: await spreadCopy.isVisible('#single-page-select') };
  };
  const copyStart = await copyPage();
  check('the copy shows one page at a time, with its list of pages', copyStart.visible && copyStart.picture === 1 && copyStart.list === 1, JSON.stringify(copyStart));
  await spreadCopy.click('#nextPanel');
  const copyNext = await copyPage();
  check('and Next turns to the following page', copyNext.picture === copyStart.picture + 1 && copyNext.list === copyNext.picture, JSON.stringify(copyNext));
  await spreadCopy.click('#nextPanel');
  const copyThird = await copyPage();
  check('page 3 too, where the click on the picture had taken the reader during the capture', copyThird.picture === 3 && copyThird.list === 3, JSON.stringify(copyThird));
  await spreadCopy.close();

  console.log('4c. The same reader left to right (Prev left of Next), captured on page 3');
  const ltrRun = await capture(`${origin}/reader/8.html#3`);
  check('no "direction" is written', recordedIn(ltrRun.dir)?.pictures?.length === 6 && !('direction' in recordedIn(ltrRun.dir)), JSON.stringify(recordedIn(ltrRun.dir)?.direction));
  const ltr = await context.newPage();
  await ltr.goto(`file://${path.join(ltrRun.dir, 'index.html')}`);
  const ltrAt = async () => { await ltr.waitForTimeout(100); return Number(await ltr.$eval('#single-page-select', (el) => el.value)); };
  await ltr.keyboard.press('ArrowRight');
  const onward = await ltrAt();
  await ltr.keyboard.press('ArrowLeft');
  await ltr.keyboard.press('ArrowLeft');
  const back = await ltrAt();
  check('the Right arrow key goes on and the Left one back', onward === 4 && back === 2, `${onward} ${back}`);
  await ltr.click('#nextPanel');
  await ltr.click('#nextPanel');
  await ltr.click('#prevPanel');
  check('and so do Next and Prev', await ltrAt() === 3, String(await ltrAt()));
  await clickHalf(ltr, '#comicImages img', 'right');
  const clickedRight = await ltrAt();
  await clickHalf(ltr, '#comicImages img', 'left');
  const clickedLeft = await ltrAt();
  check('a click on either half of the picture goes on: no "pictureSides"', clickedRight === 4 && clickedLeft === 5 && !('pictureSides' in recordedIn(ltrRun.dir)), `${clickedRight} ${clickedLeft}`);
  await ltr.close();

  console.log('4c2. The same reader where a click on the picture does nothing');
  const stillRun = await capture(`${origin}/reader/7.html#3`);
  const still = await context.newPage();
  await still.goto(`file://${path.join(stillRun.dir, 'index.html')}`);
  await clickHalf(still, '#comicImages img', 'right');
  await clickHalf(still, '#comicImages img', 'left');
  await still.waitForTimeout(100);
  const stillOn = await still.$eval('#single-page-select', (el) => el.value);
  check('nor does it in the copy, on either half', recordedIn(stillRun.dir)?.pictureStep === 0 && stillOn === '3', JSON.stringify([recordedIn(stillRun.dir)?.pictureStep, stillOn]));
  await still.close();

  console.log('4d. Which way link-based readers read');
  for (const [name, { expect, start = 1, unlinked = false }] of Object.entries(readers)) {
    const run = await capture(`${origin}/d/${name}/${start}/`);
    const data = recordedIn(run.dir);
    check(`"${name}" reads ${expect === 'rtl' ? 'right to left' : 'left to right'}`, data?.pictures?.length === 4 && data.pictures.every(Boolean) && data.direction === (expect === 'rtl' ? 'rtl' : undefined), JSON.stringify([data?.pictures?.length, data?.direction, run.job.failures]));
    const copyPage = await context.newPage();
    const requests = [];
    copyPage.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()); });
    await copyPage.goto(`file://${path.join(run.dir, 'index.html')}`);
    const shownPage = async () => {
      await copyPage.waitForTimeout(100);
      const src = await copyPage.$eval('#image-container img', (i) => i.getAttribute('src'));
      return Number(fs.readFileSync(path.join(run.dir, src), 'utf8').match(/Page (\d)/)?.[1]);
    };
    const [onwardKey, backKey] = expect === 'rtl' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft'];
    const seen = [await shownPage()];
    for (const key of [onwardKey, onwardKey, backKey]) { await copyPage.keyboard.press(key); seen.push(await shownPage()); }
    check(`  ${onwardKey} goes on, ${backKey} back`, seen.join() === [start, start + 1, start + 2, start + 1].join(), seen.join(' '));
    // The site's own controls, whichever side they are on: from page `start + 1`.
    if (name === 'manga') {
      await copyPage.click('#go-next');
      const after = await shownPage();
      await copyPage.click('#go-prev');
      await copyPage.click('#go-prev');
      check('  its Next and Prev buttons, on their mirrored sides, still go on and back', after === start + 2 && await shownPage() === start, `${after} ${await shownPage()}`);
      await copyPage.keyboard.press(onwardKey);
    }
    // The picture, from page `start + 1`: these only go on, when they turn pages at all.
    const n = await shownPage();
    const clicked = [];
    for (const half of ['left', 'right']) { await clickHalf(copyPage, '#image-container img', half); clicked.push(await shownPage()); }
    const wanted = unlinked ? [n, n] : [Math.min(4, n + 1), Math.min(4, n + 2)];
    check(unlinked ? '  a click on the picture still turns no page' : '  a click on either half of the picture goes on: no "pictureSides"', clicked.join() === wanted.join() && !('pictureSides' in data), clicked.join(' '));
    check('  no network requests', requests.length === 0, requests.join(' '));
    await copyPage.close();
  }

  console.log('4e. A reader that turns its pages in place, its picture split');
  for (const [address, direction] of [['/reader/6.html', 'rtl'], ['/reader/5.html', undefined]]) {
    const run = await capture(`${origin}${address}#3`);
    const data = recordedIn(run.dir);
    const live = await tab.evaluate(() => document.getElementById('single-page-select').value);
    const way = direction ? 'right to left' : 'left to right';
    check(`${way}: "pictureSides" is written, every page saved, the reader put back on page 3`, data?.pictureSides === true && data.direction === direction && data.pictures.length === 6 && data.pictures.every(Boolean) && run.job.failures.length === 0 && live === '3', JSON.stringify([data?.pictureSides, data?.direction, data?.pictures, live, run.job.failures]));
    const view = await context.newPage();
    await view.goto(`file://${path.join(run.dir, 'index.html')}`);
    const viewPage = async () => { await view.waitForTimeout(100); return Number(await view.$eval('#single-page-select', (el) => el.value)); };
    const [onwardHalf, backHalf] = direction ? ['left', 'right'] : ['right', 'left'];
    const clicked = [];
    for (const half of [onwardHalf, backHalf, backHalf, onwardHalf]) { await clickHalf(view, '#comicImages img', half); clicked.push(await viewPage()); }
    check(`  a click on the ${onwardHalf} half goes on, on the ${backHalf} half back`, clicked.join() === '4,3,2,3', clicked.join(' '));
    await view.selectOption('#single-page-select', '6');
    await clickHalf(view, '#comicImages img', onwardHalf);
    const last = await viewPage();
    await view.selectOption('#single-page-select', '1');
    await clickHalf(view, '#comicImages img', backHalf);
    const first = await viewPage();
    check('  nothing past the last page or before the first', last === 6 && first === 1, `${last} ${first}`);
    await view.close();
  }

  console.log('4f. Link-based readers whose own script answers a click on the picture');
  for (const [name, { sides, rtl = false, start = 1, bare = false }] of Object.entries(splitters)) {
    const url = `${origin}/s/${name}/${start}/`;
    const run = await capture(url);
    const data = recordedIn(run.dir);
    check(`"${name}": ${sides ? '"pictureSides" is written' : 'no "pictureSides"'}${rtl ? ', right to left' : ''}`, data?.pictures?.length === 5 && data.pictures.every(Boolean) && data.pictureSides === (sides || undefined) && data.direction === (rtl ? 'rtl' : undefined), JSON.stringify([data?.pictures?.length, data?.pictureSides, data?.direction, run.job.failures]));
    const live = await tab.evaluate(() => ({ entries: history.length, frames: document.querySelectorAll('iframe').length, src: document.querySelector('#image-container img').getAttribute('src') }));
    check('  the tab is left on its page, with the same history and no frame', tab.url() === url && run.entries === 2 && live.entries === run.entries && live.frames === 0 && live.src === `/img/h/${start}.svg`, JSON.stringify([tab.url(), run.entries, live]));
    const view = await context.newPage();
    const requests = [];
    view.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) requests.push(r.url()); });
    await view.goto(`file://${path.join(run.dir, 'index.html')}`);
    const viewPage = async () => {
      await view.waitForTimeout(100);
      const src = await view.$eval('#image-container img', (i) => i.getAttribute('src'));
      return Number(fs.readFileSync(path.join(run.dir, src), 'utf8').match(/Page (\d)/)?.[1]);
    };
    const clickOn = async (half) => { await clickHalf(view, '#image-container img', half); return viewPage(); };
    const [onwardHalf, backHalf] = rtl ? ['left', 'right'] : ['right', 'left'];
    if (sides) {
      const seen = [await clickOn(onwardHalf), await clickOn(onwardHalf), await clickOn(backHalf)];
      check(`  a click on the ${onwardHalf} half goes on, on the ${backHalf} half back`, seen.join() === [start + 1, start + 2, start + 1].join(), seen.join(' '));
      if (!bare) {
        await view.focus('#image-container a');
        await view.keyboard.press('Enter');
        check('  Enter on the link around the picture, which has no side, goes on', await viewPage() === start + 2, String(await viewPage()));
      }
      for (let k = 0; k < 5; k++) await clickOn(backHalf);
      const first = await viewPage();
      for (let k = 0; k < 4; k++) await clickOn(onwardHalf);
      const last = await viewPage();
      check('  nothing before the first page or past the last', first === 1 && last === 5 && await clickOn(onwardHalf) === 5, `${first} ${last}`);
      await view.keyboard.press(rtl ? 'ArrowRight' : 'ArrowLeft');
      check('  and the arrow keys agree', await viewPage() === 4, String(await viewPage()));
    } else {
      const seen = [await clickOn(backHalf), await clickOn(onwardHalf)];
      check('  a click on either half goes on, as before', seen.join() === [start + 1, start + 2].join(), seen.join(' '));
    }
    check('  no network requests, and no frame in the copy', requests.length === 0 && await view.$('iframe') === null, requests.join(' '));
    await view.close();
  }

  console.log('5. A single-page app that changed its address without reloading');
  const spaRun = await capture(`${origin}/spa/`);
  check('the tab shows the app at its new address', tab.url() === `${origin}/spa/item/3/`, tab.url());
  check('its stylesheet is saved from where it was loaded, not from the new address', spaRun.job.failures.length === 0 && !asked.includes('/spa/item/3/assets/app.css'), JSON.stringify(spaRun.job.failures));
  const spaPage = await context.newPage();
  await spaPage.goto(`file://${path.join(spaRun.dir, 'index.html')}`);
  check('and the copy keeps its style', (await spaPage.$eval('#app-title', (h) => getComputedStyle(h).color)) === 'rgb(200, 30, 90)');
  await spaPage.close();
} catch (err) {
  console.log(`FAIL  ${err.message}`);
  failed++;
} finally {
  await context.close();
  server.close();
  fs.rmSync(copy, { recursive: true, force: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  for (const d of unzipDirs) fs.rmSync(d, { recursive: true, force: true });
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
