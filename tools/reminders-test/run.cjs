/**
 * Exilir Classify reminders in Exilir Calendar (T147).
 * A local static server for the folder holding index.html; Firebase is replaced by fake-firebase-compat.js
 * and the reminder link (https://exilir.net/api/reminder-feed/<token>) is answered by route interception.
 * All data is made up. React / Babel come from cdnjs (fetched once per run, then served from memory).
 *   NODE_PATH=C:/dev/harness-tools/node_modules node tools/reminders-test/run.cjs [dirWithIndexHtml]
 *   NODE_PATH=... node tools/reminders-test/run.cjs --shots <outDir> [dirWithIndexHtml]
 * To see the checks fail on main:  git show main:index.html > <tmp>/index.html ; run with <tmp>.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '../..');
const argv = process.argv.slice(2);
const SHOTS = argv[0] === '--shots' ? path.resolve(argv[1] || path.join(__dirname, 'shots')) : null;
const DIR = path.resolve((SHOTS ? argv[2] : argv[0]) || ROOT);
const FAKE = fs.readFileSync(path.join(__dirname, 'fake-firebase-compat.js'), 'utf8');

// ── made-up data ──
const UID = 'test-uid-1';
const TK = '0123456789abcdef0123456789abcdef01234567';
const TK_OLD = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NOW = '2026-12-14T15:00:00Z'; // with timezone UTC the device's day is 2026-12-14 (a Monday)
const DIR_URL = 'https://exilir.net/classify/app/contact-directory.html';
const it = (o) => Object.assign({ repeat: 'none', projected: false, time: null, contact: '', note: '' }, o);
const ITEMS = [
    it({ id: 'r1', contactId: 'c_alpha1', contact: 'Pat Example', date: '2026-12-14', time: '18:00', note: 'Call about the quote' }),
    it({ id: 'r2', contactId: 'c_beta2', contact: 'Sam Sample', date: '2026-12-14', note: 'Send the invoice', repeat: 'weekly' }),
    it({ id: 'r3', contactId: 'c_gamma3', contact: 'Lee Placeholder', date: '2026-12-10', time: '09:30', note: 'Follow up on the estimate' }),
    it({ id: 'r4', contactId: 'c_delta4', contact: '', date: '2026-12-16', time: '08:00', note: 'Renew the parking permit', repeat: 'monthly' }),
    it({ id: 'r5', contactId: 'c_eps5', contact: 'Jo Demo', date: '2026-12-17', note: '' }),
    it({ id: 'r2-p1', contactId: 'c_beta2', contact: 'Sam Sample', date: '2026-12-21', note: 'Send the invoice', repeat: 'weekly', projected: true }),
    it({ id: 'r2-p2', contactId: 'c_beta2', contact: 'Sam Sample', date: '2026-12-28', note: 'Send the invoice', repeat: 'weekly', projected: true }),
    it({ id: 'r6', contactId: 'c_zeta6', contact: 'Max Mock', date: '2027-01-05', time: '14:15', note: 'Quarterly check-in', repeat: 'yearly' }),
    it({ id: 'r7-p', contactId: 'c_eta7', contact: 'Ana Fake', date: '2026-12-12', note: 'Water the plants', repeat: 'daily', projected: true }),
    it({ id: 'bad1', contactId: 'c_bad', contact: 'Bad', date: '2026-02-30', note: 'Bad date A' }),
    it({ id: 'bad2', contactId: 'c_bad', contact: 'Bad', date: '', note: 'Bad date B' }),
    it({ id: 'bad3', contactId: 'c_bad', contact: 'Bad', date: '12/15/2026', note: 'Bad date C' }),
    it({ id: 'bad4', contactId: 'c_bad', contact: 'Bad', note: 'Bad date D' }),
    it({ id: 'h1', contactId: '../../x"onmouseover="alert(1)', contact: '<b>Bold</b> Co', date: '2026-12-15', time: '10:00', note: '<img src=x onerror="window.__pwned=1">' }),
    it({ id: 'h2', contactId: 'a/b', contact: 'Slash Person', date: '2026-12-15', note: 'javascript:alert(1)' }),
];
const FEED = { v: 1, today: '2026-12-14', from: '2026-11-13', to: '2027-12-19', overdue: 3, truncated: true, items: ITEMS };
const SECRET_TEXTS = ['Call about the quote', 'Send the invoice', 'Follow up on the estimate', 'Renew the parking permit', 'Jo Demo', 'Quarterly check-in', 'Water the plants', 'Pat Example', 'Lee Placeholder', 'c_alpha1', 'Slash Person'];

// ── static server ──
function serve(dir) {
    const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
    const server = http.createServer((req, res) => {
        let url = decodeURIComponent(req.url.split('?')[0]);
        if (url === '/') url = '/index.html';
        const file = path.join(dir, url);
        if (!file.startsWith(dir)) { res.writeHead(403); return res.end(); }
        fs.readFile(file, (err, buf) => {
            if (err) { res.writeHead(404); return res.end(''); }
            res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
            res.end(buf);
        });
    });
    return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const cdnCache = new Map();
let pass = 0, fail = 0;
const failures = [];
let group = '';
const check = (ok, msg) => { if (ok) pass++; else { fail++; failures.push(group + ': ' + msg); console.log('  FAIL ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Open the calendar. o: { hash, user (uid|null), docs, feed (fn(req) -> {status, body} | 'abort'), width, dark, tz, now, fonts, trackHref }
 * Returns { page, context, feedReqs, outside, hrefs, consoleLines }.
 */
async function open(browser, base, o = {}) {
    const width = o.width || 1280, phone = width < 600;
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 1000 }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone, timezoneId: o.tz || 'UTC', acceptDownloads: true });
    const st = { feedReqs: [], outside: [], hrefs: [], consoleLines: [], feed: o.feed || (() => ({ status: 200, body: FEED })) };
    let page;
    await context.route((u) => !u.href.startsWith(base), async (route) => {
        const req = route.request(), url = req.url();
        if (o.trackHref && page) st.hrefs.push({ url, href: await page.evaluate(() => location.href).catch(() => 'unreadable') });
        if (/gstatic\.com\/firebasejs\/.*firebase-app-compat\.js/.test(url)) return route.fulfill({ contentType: 'text/javascript', body: FAKE });
        if (/gstatic\.com\/firebasejs\//.test(url)) return route.fulfill({ contentType: 'text/javascript', body: '' });
        if (url.startsWith('https://exilir.net/api/reminder-feed/')) {
            st.feedReqs.push({ url, method: req.method(), headers: await req.allHeaders() });
            const r = st.feed(req);
            if (r === 'abort') return route.abort('failed');
            return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) });
        }
        if (/cdnjs\.cloudflare\.com/.test(url)) {
            if (!cdnCache.has(url)) { const resp = await route.fetch(); cdnCache.set(url, await resp.body()); }
            return route.fulfill({ contentType: 'text/javascript', body: cdnCache.get(url) });
        }
        if (/fonts\.(googleapis|gstatic)\.com/.test(url)) return o.fonts ? route.continue() : route.abort(); // the page's web font
        st.outside.push(url);
        return route.abort();
    });
    const cfg = { user: o.user === undefined ? { uid: UID } : o.user, signInAs: { uid: UID }, docs: o.docs || {} };
    await context.addInitScript(([c, dark]) => {
        window.__FAKE = c;
        if (dark) try { localStorage.setItem('exilirCalendarDark', 'true'); } catch (e) {}
    }, [cfg, !!o.dark]);
    page = await context.newPage();
    page.on('console', (m) => st.consoleLines.push(m.type() + ': ' + m.text()));
    page.on('pageerror', (e) => st.consoleLines.push('pageerror: ' + e.message));
    await page.clock.setFixedTime(new Date(o.now || NOW));
    await page.goto(base + '/' + (o.hash || ''), { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('h1') && document.querySelector('h1').textContent.includes('Exilir Calendar'), null, { timeout: 15000 }).catch(() => {});
    await sleep(700);
    return Object.assign(st, { page, context });
}

const writes = (page) => page.evaluate(() => window.__writes || []);
async function settle(page) { // until no new Firestore write for 1.3 s (the appointment save waits 1 s)
    let n = -1;
    for (let i = 0; i < 20; i++) { const w = (await writes(page)).length; if (w === n) return; n = w; await sleep(1300); }
}
const text = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText), sel);
const has = async (page, sel) => (await page.locator(sel).count()) > 0;
const btn = (page, scope, name) => page.locator(scope + ' button', { hasText: name });
async function clickIf(loc) { if (await loc.count()) { await loc.first().click(); return true; } return false; }
const norm = (s) => String(s).replace(/[\u202f\u00a0]/g, ' ');
// The month grid's day buttons (numbers only)
async function clickDay(page, n) {
    const days = page.locator('button').filter({ hasText: new RegExp('^' + n + '$') });
    const c = await days.count();
    for (let i = 0; i < c; i++) { const b = days.nth(i); if ((await b.innerText()).trim().split('\n')[0] === String(n)) { await b.click(); await sleep(250); return true; } }
    return false;
}
async function dayRows(page) {
    return page.evaluate(() => [...document.querySelectorAll('[data-cls="day-reminder"]')].map((e) => ({ text: e.innerText, links: [...e.querySelectorAll('a')].map((a) => ({ href: a.getAttribute('href'), target: a.target, rel: a.rel })), buttons: e.querySelectorAll('button').length })));
}
async function noTokenAnywhere(st, tk, label) {
    const where = await st.page.evaluate((t) => {
        const out = [];
        if (document.documentElement.outerHTML.includes(t)) out.push('DOM');
        for (const el of document.querySelectorAll('input,textarea')) if ((el.value || '').includes(t)) out.push('input value');
        for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k.includes(t) || (s.getItem(k) || '').includes(t)) out.push('storage'); }
        if (document.cookie.includes(t)) out.push('cookie');
        if (location.href.includes(t)) out.push('address');
        return out;
    }, tk);
    check(where.length === 0, label + ': token found in ' + where.join(', '));
    const lines = st.consoleLines.filter((l) => l.includes(tk));
    check(lines.length === 0, label + ': token in a console line: ' + lines.join(' | '));
}

async function run(browser, base) {
    // 1. Hand-off: fragment removed before any network call; token kept out of the page
    group = 'hand-off';
    {
        const st = await open(browser, base, { hash: '#classify=' + TK, trackHref: true });
        const leaked = st.hrefs.filter((h) => h.href.includes('#') || h.href.includes(TK));
        check(st.hrefs.length >= 3, 'outside requests were watched (' + st.hrefs.length + ')');
        check(leaked.length === 0, 'address still had the fragment during ' + leaked.length + ' network call(s): ' + leaked.slice(0, 2).map((h) => h.url.slice(0, 70)).join(', '));
        check(!(await st.page.evaluate(() => location.hash)), 'address has no fragment after load');
        const card = await text(st.page, '[data-cls="connect"]');
        check(card.length === 1 && card[0].includes('Connect your Exilir Classify reminders? This calendar will show them, read only.'), 'connect card shows its question');
        check(card[0] && !card[0].includes('Sign in first') && !card[0].includes('replaces'), 'signed in, nothing saved: no sign-in or replace wording');
        await noTokenAnywhere(st, TK, 'before Connect');
        await settle(st.page);
        await clickIf(btn(st.page, '[data-cls="connect"]', 'Connect'));
        await sleep(800);
        check(!(await has(st.page, '[data-cls="connect"]')), 'card closes after Connect');
        check(st.feedReqs.length === 1, 'the link is fetched once after Connect (' + st.feedReqs.length + ')');
        await noTokenAnywhere(st, TK, 'after Connect');
        // a fragment that is not a hand-off is left alone
        const st2 = await open(browser, base, { hash: '#classify=XYZ' });
        check((await st2.page.evaluate(() => location.hash)) === '#classify=XYZ', 'other fragments are left as they are');
        check(!(await has(st2.page, '[data-cls="connect"]')), 'no card for other fragments');
        await st2.context.close();
        check(st.outside.length === 0, 'no unexpected outside requests: ' + st.outside.slice(0, 3).join(', '));
        await st.context.close();
    }

    // 2. Signed out -> sign in -> Connect writes only classifyFeed
    group = 'signed out';
    {
        const st = await open(browser, base, { hash: '#classify=' + TK, user: null });
        const card = (await text(st.page, '[data-cls="connect"]'))[0] || '';
        check(card.includes('Sign in first'), 'signed out: the card says to sign in first');
        check(!(await btn(st.page, '[data-cls="connect"]', /^Connect$/).count()), 'signed out: no Connect button');
        check((await writes(st.page)).length === 0, 'signed out: nothing written');
        check(st.feedReqs.length === 0, 'signed out: the link is not fetched');
        await clickIf(btn(st.page, '[data-cls="connect"]', 'Sign in with Google'));
        await sleep(600);
        await settle(st.page);
        const card2 = (await text(st.page, '[data-cls="connect"]'))[0] || '';
        check(card2.includes('Connect your Exilir Classify') && !card2.includes('Sign in first'), 'after sign-in the card (token kept) offers Connect');
        check(!(await writes(st.page)).some((w) => JSON.stringify(w).includes('classifyFeed')), 'sign-in itself writes no classifyFeed');
        const before = (await writes(st.page)).length;
        await clickIf(btn(st.page, '[data-cls="connect"]', /^Connect$/));
        await sleep(1500);
        const delta = (await writes(st.page)).slice(before);
        check(delta.length === 1, 'Connect makes exactly one write (' + delta.length + ')');
        const w = delta[0] || {};
        check(w.op === 'set' && w.path === 'calendars/' + UID && w.merge === true, 'Connect writes calendars/{uid} with merge');
        check(JSON.stringify(w.data) === JSON.stringify({ classifyFeed: TK }), 'Connect writes only classifyFeed: ' + JSON.stringify(Object.keys(w.data || {})));
        check(st.feedReqs.length === 1, 'reminders fetched after connecting');
        await st.context.close();
    }

    // 3. Not now writes nothing
    group = 'not now';
    {
        const st = await open(browser, base, { hash: '#classify=' + TK });
        await settle(st.page);
        const before = (await writes(st.page)).length;
        await clickIf(btn(st.page, '[data-cls="connect"]', 'Not now'));
        await sleep(1500);
        check(await st.page.evaluate(() => document.querySelectorAll('[data-cls="connect"]').length === 0), 'Not now closes the card');
        check((await writes(st.page)).length === before, 'Not now writes nothing');
        check(st.feedReqs.length === 0, 'Not now fetches nothing');
        check(await has(st.page, 'h1'), 'page still works');
        await st.context.close();
    }

    // 4. Replacing a saved link asks first; the same link needs no card
    group = 'replace';
    {
        const st = await open(browser, base, { hash: '#classify=' + TK, docs: { ['calendars/' + UID]: { classifyFeed: TK_OLD, feedToken: 'f'.repeat(40) } } });
        const card = (await text(st.page, '[data-cls="connect"]'))[0] || '';
        check(card.includes('already connected') && card.includes('replaces'), 'card says it will replace the saved link');
        check(st.feedReqs.length === 1 && st.feedReqs[0].url.includes(TK_OLD), 'the saved link keeps working until replaced');
        check(!(await writes(st.page)).some((w) => JSON.stringify(w).includes('classifyFeed')), 'nothing replaced before Connect');
        await settle(st.page);
        const before = (await writes(st.page)).length;
        await clickIf(btn(st.page, '[data-cls="connect"]', /^Connect$/));
        await sleep(1200);
        const delta = (await writes(st.page)).slice(before);
        check(delta.length === 1 && JSON.stringify(delta[0].data) === JSON.stringify({ classifyFeed: TK }), 'Connect replaces it with the new link only');
        check(st.feedReqs.length === 2 && st.feedReqs[1].url.includes(TK), 'the new link is fetched');
        await st.context.close();
        const same = await open(browser, base, { hash: '#classify=' + TK, docs: { ['calendars/' + UID]: { classifyFeed: TK } } });
        check(!(await has(same.page, '[data-cls="connect"]')), 'the link already saved: no card');
        check(!(await same.page.evaluate(() => location.hash)), 'the link already saved: fragment still removed');
        await same.context.close();
    }

    // 5. The fetch and the refresh rules
    group = 'fetch';
    {
        const docs = { ['calendars/' + UID]: { classifyFeed: TK } };
        const st = await open(browser, base, { docs });
        check(st.feedReqs.length === 1, 'fetched once on load (' + st.feedReqs.length + ')');
        const r = st.feedReqs[0];
        if (r) {
            const u = new URL(r.url);
            check(u.origin + u.pathname === 'https://exilir.net/api/reminder-feed/' + TK, 'fetches the saved link');
            check(JSON.stringify([...u.searchParams.keys()]) === '["today"]' && u.searchParams.get('today') === '2026-12-14', 'only today=<local day> is sent: ' + u.search);
            check(r.method === 'GET', 'GET');
            const hk = Object.keys(r.headers).map((k) => k.toLowerCase());
            check(!hk.includes('cookie') && !hk.includes('authorization') && !hk.includes('referer'), 'no cookie, authorization or referer: ' + hk.join(','));
        }
        await btn(st.page, '[data-cls="card"]', 'Refresh').click().catch(() => {});
        await sleep(500);
        check(st.feedReqs.length === 1, 'Refresh within a minute does not fetch');
        check(((await text(st.page, '[data-cls="card"]'))[0] || '').includes('Already up to date'), 'Refresh within a minute says so');
        await st.page.clock.setFixedTime(new Date(Date.parse(NOW) + 61000));
        await btn(st.page, '[data-cls="card"]', 'Refresh').click().catch(() => {});
        await sleep(600);
        check(st.feedReqs.length === 2, 'Refresh after a minute fetches (' + st.feedReqs.length + ')');
        const vis = async (ms) => { await st.page.clock.setFixedTime(new Date(Date.parse(NOW) + ms)); await st.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(600); };
        await vis(61000 + 120000);
        check(st.feedReqs.length === 2, 'tab visible after 2 minutes: no fetch');
        await vis(61000 + 300000);
        check(st.feedReqs.length === 3, 'tab visible after 5 minutes: fetches (' + st.feedReqs.length + ')');
        await st.context.close();
        const far = await open(browser, base, { docs, tz: 'Pacific/Kiritimati' }); // UTC+14: already Dec 15 there
        check(far.feedReqs[0] && new URL(far.feedReqs[0].url).searchParams.get('today') === '2026-12-15', "today is the device's local day (UTC+14 -> 2026-12-15)");
        await far.context.close();
        const out = await open(browser, base, { docs, user: null });
        check(out.feedReqs.length === 0, 'signed out: no fetch');
        await out.context.close();
    }

    // 6. Month view, day rows, the card; 7. isolation; 8. hostile content
    group = 'display';
    {
        // one appointment of the account's own on Dec 15 (a signed-in user sees no samples since T183)
        const OWN_APPT = { id: 1765800000000.5, title: 'Gym session', date: 'Tue, Dec 15, 2026', time: '7:00 AM', dateObj: '2026-12-15T00:00:00.000Z', timeHour: 7, sortKey: Date.parse('2026-12-15T00:00:00Z') + 420, raw: 'Gym session', category: 'personal', notes: '', reminder: 'none' };
        const docs = { ['calendars/' + UID]: { classifyFeed: TK, appointments: JSON.stringify([OWN_APPT]) } };
        const st = await open(browser, base, { docs });
        const p = st.page;
        const markers = await p.evaluate(() => [...document.querySelectorAll('[data-cls="marker"]')].map((m) => ({ day: m.closest('button').innerText.trim().split('\n')[0], svg: !!m.querySelector('svg path'), round: getComputedStyle(m).borderRadius })));
        check(JSON.stringify(markers.map((m) => m.day)) === JSON.stringify(['10', '12', '14', '15', '16', '17', '21', '28']), 'bell markers on Dec 10, 12, 14, 15, 16, 17, 21, 28: ' + markers.map((m) => m.day).join(','));
        check(markers.length > 0 && markers.every((m) => m.svg && m.round !== '50%'), 'markers are a bell shape, not a round dot');
        check(((await text(p, '[data-cls="legend"]'))[0] || '').includes('Exilir Classify reminder'), 'one-line legend under the grid');
        check(((await text(p, 'body'))[0] || '').indexOf('Bad date') < 0, 'items without a real date are ignored');

        await clickDay(p, 14);
        let rows = await dayRows(p);
        check(rows.length === 2, 'Dec 14: two reminder rows (' + rows.length + ')');
        check(rows[0] && norm(rows[0].text).includes('Sam Sample: Send the invoice') && rows[0].text.includes('All day') && rows[0].text.includes('repeats weekly'), 'all-day repeating row: ' + (rows[0] && rows[0].text));
        check(rows[1] && norm(rows[1].text).includes('Pat Example: Call about the quote') && norm(rows[1].text).includes('6:00 PM') && !rows[1].text.includes('repeats'), 'timed row with 6:00 PM: ' + (rows[1] && norm(rows[1].text)));
        check(rows.every((r) => r.buttons === 0), 'no Edit or Delete on reminder rows');
        check(rows[1] && rows[1].links.length === 1 && rows[1].links[0].href === DIR_URL + '?view=c_alpha1' && rows[1].links[0].target === '_blank' && rows[1].links[0].rel === 'noopener noreferrer', 'Open in Exilir Classify link (new tab, noopener noreferrer)');
        check(rows.every((r) => !r.text.includes('overdue')), 'today is not overdue');
        check(!((await text(p, 'body'))[0] || '').includes('No appointments this day'), '"No appointments this day" hidden when the day has reminders');
        await clickDay(p, 10);
        rows = await dayRows(p);
        check(rows.length === 1 && norm(rows[0].text).includes('Lee Placeholder: Follow up on the estimate') && norm(rows[0].text).includes('9:30 AM') && rows[0].text.includes('overdue'), 'Dec 10: overdue row');
        await clickDay(p, 12);
        rows = await dayRows(p);
        check(rows.length === 1 && rows[0].text.includes('repeats daily') && !rows[0].text.includes('overdue'), 'Dec 12: a projected date is never overdue');
        await clickDay(p, 16);
        rows = await dayRows(p);
        check(rows.length === 1 && rows[0].text.split('\n')[0] === 'Renew the parking permit' && rows[0].text.includes('repeats monthly'), 'empty contact: just the note');
        await clickDay(p, 17);
        rows = await dayRows(p);
        check(rows.length === 1 && rows[0].text.split('\n')[0] === 'Jo Demo: Reminder', 'empty note: "Jo Demo: Reminder"');
        await clickDay(p, 3);
        check(((await text(p, 'body'))[0] || '').includes('No appointments this day') && (await dayRows(p)).length === 0, 'a day with neither: "No appointments this day"');
        await clickDay(p, 15); // has the account's own appointment and two hostile reminders
        const order = await p.evaluate(() => { const first = document.querySelector('[data-cls="day-reminder"]'); if (!first) return ''; const list = first.parentElement; const kids = [...list.children]; return kids.map((k) => (k.matches('[data-cls="day-reminder"]') ? 'R' : k.querySelector('button[title="Edit"]') ? 'A' : '-')).join(''); });
        check(/A+R+/.test(order) && order.indexOf('R') > order.lastIndexOf('A'), 'reminders come after the appointments: ' + order);
        rows = await dayRows(p);
        const hostile = rows.find((r) => r.text.includes('onerror')), slash = rows.find((r) => r.text.includes('Slash Person'));
        check(hostile && hostile.text.includes('<b>Bold</b> Co: <img src=x onerror="window.__pwned=1">'), 'hostile note and contact shown as text');
        check(hostile && hostile.links.length === 0, 'contactId with slashes and quotes: no link');
        check(slash && slash.links.length === 0, 'contactId "a/b": no link');
        check(await p.evaluate(() => window.__pwned === undefined && !document.querySelector('img[src="x"]') && !document.querySelector('[data-cls] b')), 'no element made from the content, nothing ran');
        const allLinks = await p.evaluate(() => [...document.querySelectorAll('a[href*="exilir.net/classify/app"]')].map((a) => a.getAttribute('href')));
        check(allLinks.length > 0 && allLinks.every((h) => /^https:\/\/exilir\.net\/classify\/app\/contact-directory\.html(\?view=[A-Za-z0-9_-]{1,64})?$/.test(h)), 'every Classify link is the directory or a safe ?view=');

        const card = (await text(p, '[data-cls="card"]'))[0] || '';
        const next = (await text(p, '[data-cls="next"]')).map(norm);
        check(next.length === 5, 'card: next 5 (' + next.length + ')');
        const want = [['Mon, Dec 14', 'All day', 'Sam Sample', 'Send the invoice'], ['Mon, Dec 14', '6:00 PM', 'Pat Example'], ['Tue, Dec 15', 'All day', 'Slash Person'], ['Tue, Dec 15', '10:00 AM', '<b>Bold</b> Co'], ['Wed, Dec 16', '8:00 AM', 'Renew the parking permit']];
        check(want.every((w, i) => next[i] && w.every((s) => next[i].includes(s))), 'card: rows in date/time order with date, time, contact, note');
        check(card.includes('+4 more'), 'card: +4 more');
        check(card.includes('3 overdue in Exilir Classify') && await p.evaluate((u) => { const a = [...document.querySelectorAll('[data-cls="card"] a')].find((x) => x.innerText.includes('overdue')); return !!a && a.getAttribute('href') === u && a.target === '_blank' && a.rel === 'noopener noreferrer'; }, DIR_URL), 'card: overdue count links to the directory');
        check(card.includes('some are not shown'), 'card: truncated note');
        check(!card.includes('Lee Placeholder'), 'card: overdue items are not in "next"');

        // isolation: not appointments
        const cTxt = await p.evaluate((list) => { // every text node with reminder content must sit inside [data-cls]
            const bad = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            while (w.nextNode()) { const n = w.currentNode; if (list.some((s) => n.nodeValue.includes(s)) && !n.parentElement.closest('[data-cls]')) bad.push(n.nodeValue.slice(0, 40)); }
            return bad;
        }, SECRET_TEXTS);
        check(cTxt.length === 0, 'reminder text only in reminder elements (not table, timeline or chart): ' + cTxt.join(' | '));
        await p.fill('input[placeholder="Dentist, Meeting..."]', 'Overlap check today');
        await p.fill('input[placeholder="5:00pm"]', '6:00pm');
        await p.locator('button', { hasText: /^Add$/ }).click();
        await sleep(400);
        check(!((await text(p, 'body'))[0] || '').includes('Possible conflict'), 'an appointment at a reminder\'s time is no conflict');
        await settle(p);
        const dl = async (label) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 5000 }), p.locator('button', { hasText: label }).first().click()]); return fs.readFileSync(await d.path(), 'utf8'); };
        const csv = await dl('CSV').catch(() => ''), ics = await dl('.ics').catch(() => '');
        check(csv.includes('Overlap check') && ics.includes('Overlap check'), 'exports were read');
        check(!SECRET_TEXTS.some((s) => csv.includes(s) || ics.includes(s)), 'no reminder in the CSV or ICS export');
        const ws = await writes(p);
        const wsBad = ws.filter((w) => SECRET_TEXTS.some((s) => JSON.stringify(w).includes(s)) || (JSON.stringify(w).includes(TK) && !(w.path === 'calendars/' + UID && JSON.stringify(w.data) === JSON.stringify({ classifyFeed: TK }))));
        check(ws.some((w) => w.path.startsWith('feeds/')) && ws.some((w) => w.data && w.data.appointments), 'calendars and feeds writes were made (' + ws.length + ')');
        check(wsBad.length === 0, 'no reminder in any calendars or feeds write: ' + wsBad.map((w) => w.path).join(','));
        const ls = await p.evaluate(() => JSON.stringify(Object.assign({}, localStorage)) + JSON.stringify(Object.assign({}, sessionStorage)));
        check(!SECRET_TEXTS.some((s) => ls.includes(s)) && !ls.includes(TK), 'no reminder or token in localStorage / sessionStorage');
        await noTokenAnywhere(st, TK, 'connected');
        await st.context.close();
    }

    // T179: Classify's Every 3 months repeat ("quarterly"), next to the other repeat values
    group = 'repeats';
    {
        const Q = (id, date, projected) => it({ id, contactId: 'c_hoa', contact: 'Deer Trail HOA', date, note: 'HOA dues', repeat: 'quarterly', projected });
        const items = [Q('q', '2027-01-01', false), Q('q-p1', '2027-04-01', true), Q('q-p2', '2027-07-01', true), Q('q-p3', '2027-10-01', true),
            it({ id: 'd', contactId: 'c_d', contact: 'Daily Co', date: '2026-12-18', note: 'Daily one', repeat: 'daily' }),
            it({ id: 'w', contactId: 'c_w', contact: 'Weekly Co', date: '2026-12-18', note: 'Weekly one', repeat: 'weekly' }),
            it({ id: 'm', contactId: 'c_m', contact: 'Monthly Co', date: '2026-12-18', note: 'Monthly one', repeat: 'monthly' }),
            it({ id: 'y', contactId: 'c_y', contact: 'Yearly Co', date: '2026-12-18', note: 'Yearly one', repeat: 'yearly' }),
            it({ id: 'n', contactId: 'c_n', contact: 'Plain Co', date: '2026-12-18', note: 'No repeat' }),
            it({ id: 'u', contactId: 'c_u', contact: 'Odd Co', date: '2026-12-18', note: 'Unknown repeat', repeat: 'fortnightly' })];
        const st = await open(browser, base, { docs: { ['calendars/' + UID]: { classifyFeed: TK } }, feed: () => ({ status: 200, body: Object.assign({}, FEED, { items, overdue: 0, truncated: false }) }) });
        const p = st.page;
        const markerDays = () => p.evaluate(() => [...document.querySelectorAll('[data-cls="marker"]')].map((m) => m.closest('button').innerText.trim().split('\n')[0]));
        // the month calendar's own › (the date picker of the form has one too)
        const next = async () => { await p.evaluate(() => { const box = document.querySelector('[data-cls="legend"]').closest('div[style*="border-radius: 16px"]'); [...box.querySelectorAll('button')].find((x) => x.textContent.trim() === '\u203A').click(); }); await sleep(250); };
        const title = () => p.evaluate(() => { const h = [...document.querySelector('[data-cls="legend"]').closest('div[style*="border-radius: 16px"]').querySelectorAll('span,div')].find((e) => /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}$/.test(e.textContent.trim())); return h ? h.textContent.trim() : null; });
        // December 2026: the other repeat values keep their words
        await clickDay(p, 18);
        let rows = await dayRows(p);
        const tagOf = (who) => { const r = rows.find((x) => norm(x.text).startsWith(who)); return r ? (r.text.match(/repeats [a-z0-9 ]+/) || [null])[0] : 'missing'; };
        check(rows.length === 6, 'Dec 18: six rows (' + rows.length + ')');
        check(tagOf('Daily Co') === 'repeats daily' && tagOf('Weekly Co') === 'repeats weekly' && tagOf('Monthly Co') === 'repeats monthly' && tagOf('Yearly Co') === 'repeats yearly',
            'daily / weekly / monthly / yearly tags unchanged: ' + ['Daily Co', 'Weekly Co', 'Monthly Co', 'Yearly Co'].map(tagOf).join(', '));
        check(tagOf('Plain Co') === null && tagOf('Odd Co') === null, 'no repeat and an unknown repeat: no tag');
        // January to October 2027: Deer Trail HOA on the 1st of Jan, Apr, Jul and Oct, tagged "repeats every 3 months"
        const seen = {};
        for (let i = 0; i < 10; i++) {
            await next();
            const t = await title();
            const days = await markerDays();
            seen[t] = days;
            if (days.includes('1')) {
                await clickDay(p, 1);
                rows = await dayRows(p);
                const r = rows.find((x) => norm(x.text).startsWith('Deer Trail HOA: HOA dues'));
                check(!!r && r.text.includes('repeats every 3 months') && !r.text.includes('repeats quarterly') && !r.text.includes('overdue'), t + ' 1st: HOA row tagged "repeats every 3 months": ' + (r && norm(r.text)));
                if (process.env.T179_SHOTS) {
                    const box = await p.evaluate(() => { const m = document.querySelector('[data-cls="legend"]').closest('div[style*="border-radius: 16px"]'); const a = m.getBoundingClientRect(); return { x: a.x - 8, y: a.y + scrollY - 8, w: a.width + 16, h: a.height + 16 }; });
                    fs.mkdirSync(process.env.T179_SHOTS, { recursive: true });
                    await p.screenshot({ path: path.join(process.env.T179_SHOTS, 'hoa-' + t.toLowerCase().replace(' ', '-') + '.png'), fullPage: true, clip: { x: Math.max(0, box.x), y: box.y, width: box.w, height: box.h } });
                }
            }
        }
        const hoaMonths = Object.keys(seen).filter((k) => seen[k].includes('1'));
        check(JSON.stringify(hoaMonths) === JSON.stringify(['January 2027', 'April 2027', 'July 2027', 'October 2027']), 'HOA marker on the 1st of Jan, Apr, Jul, Oct 2027 only: ' + JSON.stringify(seen));
        check(st.consoleLines.filter((l) => /^pageerror/.test(l)).length === 0, 'no page errors: ' + st.consoleLines.filter((l) => /^pageerror/.test(l)).join(' | '));
        await st.context.close();
    }

    // 2000 items at most
    group = 'limits';
    {
        const many = []; for (let i = 0; i < 2500; i++) many.push(it({ id: 'm' + i, contactId: 'c' + i, contact: 'Person ' + i, date: '2027-0' + (1 + (i % 9)) + '-1' + (i % 9), note: 'Item ' + i }));
        const st = await open(browser, base, { docs: { ['calendars/' + UID]: { classifyFeed: TK } }, feed: () => ({ status: 200, body: Object.assign({}, FEED, { items: many, overdue: 0, truncated: false }) }) });
        const card = (await text(st.page, '[data-cls="card"]'))[0] || '';
        check(card.includes('+1995 more'), 'at most 2000 items are drawn (+1995 more): ' + (card.match(/\+\d+ more/) || [''])[0]);
        check(!card.includes('overdue in') && !card.includes('not shown'), 'no overdue / truncated lines when 0 / false');
        await st.context.close();
    }

    // 404, failures, Disconnect
    group = 'states';
    {
        const docs = { ['calendars/' + UID]: { classifyFeed: TK } };
        const st = await open(browser, base, { docs, feed: () => ({ status: 404, body: { error: 'not_found' } }) });
        const card = (await text(st.page, '[data-cls="card"]'))[0] || '';
        check(card.includes('The link was turned off or replaced in Exilir Classify.'), '404: message');
        check(!(await has(st.page, '[data-cls="marker"]')) && !(await has(st.page, '[data-cls="next"]')), '404: no reminders shown');
        await settle(st.page);
        const before = (await writes(st.page)).length;
        await clickIf(btn(st.page, '[data-cls="card"]', 'Remove connection'));
        await sleep(800);
        const delta = (await writes(st.page)).slice(before);
        check(delta.length === 1 && delta[0].path === 'calendars/' + UID && JSON.stringify(delta[0].data) === '{"classifyFeed":"<delete>"}' && delta[0].merge, '404: Remove connection deletes classifyFeed only');
        check(!(await has(st.page, '[data-cls="card"]')) && !(await has(st.page, '[data-cls="legend"]')), '404: card gone after removing');
        await st.context.close();

        let mode = 'ok';
        const st2 = await open(browser, base, { docs, feed: () => (mode === 'ok' ? { status: 200, body: FEED } : mode === 'abort' ? 'abort' : { status: 500, body: '{}' }) });
        mode = 'abort';
        await st2.page.clock.setFixedTime(new Date(Date.parse(NOW) + 61000));
        await btn(st2.page, '[data-cls="card"]', 'Refresh').click().catch(() => {});
        await sleep(700);
        let c2 = (await text(st2.page, '[data-cls="card"]'))[0] || '';
        check(st2.feedReqs.length === 2 && c2.includes("Couldn't refresh the reminders"), 'network failure: a short note');
        check((await st2.page.locator('[data-cls="marker"]').count()) === 8 && (await st2.page.locator('[data-cls="next"]').count()) === 5, 'network failure: what was loaded stays');
        mode = '500';
        await st2.page.clock.setFixedTime(new Date(Date.parse(NOW) + 130000));
        await btn(st2.page, '[data-cls="card"]', 'Refresh').click().catch(() => {});
        await sleep(700);
        c2 = (await text(st2.page, '[data-cls="card"]'))[0] || '';
        check(st2.feedReqs.length === 3 && c2.includes("Couldn't refresh") && (await st2.page.locator('[data-cls="marker"]').count()) === 8, 'server error: note, items kept');

        // Disconnect asks once in the page
        await settle(st2.page);
        const b2 = (await writes(st2.page)).length;
        let dialogs = 0; st2.page.on('dialog', (d) => { dialogs++; d.dismiss(); });
        await btn(st2.page, '[data-cls="card"]', 'Disconnect').click().catch(() => {});
        await sleep(300);
        c2 = (await text(st2.page, '[data-cls="card"]'))[0] || '';
        check(c2.includes('Stop showing Exilir Classify reminders here?') && dialogs === 0, 'Disconnect asks in the page (no browser dialog)');
        await btn(st2.page, '[data-cls="card"]', 'Cancel').click().catch(() => {});
        await sleep(300);
        check((await writes(st2.page)).length === b2 && (await has(st2.page, '[data-cls="card"]')), 'Cancel keeps the connection');
        await btn(st2.page, '[data-cls="card"]', 'Disconnect').click().catch(() => {});
        await sleep(200);
        await btn(st2.page, '[data-cls="card"]', 'Disconnect').last().click().catch(() => {});
        await sleep(800);
        const d2 = (await writes(st2.page)).slice(b2);
        check(d2.length === 1 && JSON.stringify(d2[0].data) === '{"classifyFeed":"<delete>"}' && d2[0].merge, 'Disconnect deletes classifyFeed only');
        check(!(await has(st2.page, '[data-cls="card"]')) && !(await has(st2.page, '[data-cls="marker"]')) && !(await has(st2.page, '[data-cls="legend"]')), 'Disconnect hides the card, markers and legend');
        await st2.context.close();

        const st3 = await open(browser, base, { docs, feed: () => 'abort' });
        const c3 = (await text(st3.page, '[data-cls="card"]'))[0] || '';
        check(c3.includes("Couldn't load the reminders"), 'failure on first load: a short note');
        await st3.context.close();
    }

    // Phones and dark mode
    group = 'layout';
    {
        const long = it({ id: 'long', contactId: 'c_long', contact: 'A Very Long Company Name Incorporated Example', date: '2026-12-15', time: '11:00', note: 'x'.repeat(500), repeat: 'monthly' });
        const feed = () => ({ status: 200, body: Object.assign({}, FEED, { items: ITEMS.concat([long]) }) });
        for (const dark of [false, true]) for (const width of [390, 375, 360]) {
            const st = await open(browser, base, { width, dark, hash: '#classify=' + TK, docs: { ['calendars/' + UID]: { classifyFeed: TK_OLD } }, feed });
            await clickDay(st.page, 15);
            const m = await st.page.evaluate(() => {
                const vw = document.documentElement.clientWidth;
                const els = [...document.querySelectorAll('[data-cls], [data-cls] *')];
                const out = els.filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > vw + 0.5 || r.left < -0.5); }).length;
                const card = document.querySelector('[data-cls="card"]');
                return { vw, sw: document.documentElement.scrollWidth, out, n: els.length, bg: card && getComputedStyle(card).backgroundColor, connect: !!document.querySelector('[data-cls="connect"]'), rows: document.querySelectorAll('[data-cls="day-reminder"]').length };
            });
            const tag = (dark ? 'dark ' : 'light ') + width;
            check(m.connect && m.rows === 3 && m.n > 20, tag + ': connect card, month rows and card drawn');
            check(m.sw <= m.vw, tag + ': no sideways scroll (' + m.sw + ' > ' + m.vw + ')');
            check(m.out === 0, tag + ': ' + m.out + ' reminder element(s) past the screen edge');
            check(m.bg === (dark ? 'rgb(30, 41, 59)' : 'rgb(255, 255, 255)'), tag + ': card follows the theme (' + m.bg + ')');
            await st.context.close();
        }
    }
}

async function shots(browser, base) {
    fs.mkdirSync(SHOTS, { recursive: true });
    const docs = { ['calendars/' + UID]: { classifyFeed: TK } };
    for (const dark of [false, true]) for (const width of [1440, 390]) {
        const tag = (dark ? 'dark' : 'light') + '-' + width;
        // connect card (replacing a saved link)
        let st = await open(browser, base, { width, dark, fonts: true, hash: '#classify=' + TK, docs: { ['calendars/' + UID]: { classifyFeed: TK_OLD } } });
        await st.page.locator('[data-cls="connect"]').screenshot({ path: path.join(SHOTS, 'connect-' + tag + '.png') }).catch((e) => console.log('shot failed', e.message));
        await st.context.close();
        st = await open(browser, base, { width, dark, fonts: true, hash: '#classify=' + TK, user: null });
        await st.page.locator('[data-cls="connect"]').screenshot({ path: path.join(SHOTS, 'connect-signed-out-' + tag + '.png') }).catch(() => {});
        await st.context.close();
        // month with markers + selected day, and the card
        st = await open(browser, base, { width, dark, fonts: true, docs });
        await clickDay(st.page, 14);
        const box = await st.page.evaluate(() => { const m = document.querySelector('[data-cls="legend"]').closest('div[style*="border-radius: 16px"]'); const c = document.querySelector('[data-cls="card"]'); const a = m.getBoundingClientRect(), b = c.getBoundingClientRect(); return { x: a.x - 8, y: a.y + scrollY - 8, w: a.width + 16, h: b.bottom - a.top + 16 }; });
        await st.page.screenshot({ path: path.join(SHOTS, 'month-and-card-' + tag + '.png'), fullPage: true, clip: { x: Math.max(0, box.x), y: box.y, width: Math.min(box.w, width), height: box.h } });
        await st.context.close();
        // 404
        st = await open(browser, base, { width, dark, fonts: true, docs, feed: () => ({ status: 404, body: { error: 'not_found' } }) });
        await st.page.locator('[data-cls="card"]').screenshot({ path: path.join(SHOTS, 'gone-404-' + tag + '.png') });
        await st.context.close();
        console.log('shots ' + tag);
    }
}

(async () => {
    const server = await serve(DIR);
    const base = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        if (SHOTS) await shots(browser, base);
        else {
            console.log('Testing ' + path.join(DIR, 'index.html'));
            await run(browser, base);
            console.log('\n' + pass + ' passed, ' + fail + ' failed');
        }
    } catch (e) { console.log('ERROR ' + (e && e.stack || e)); fail++; }
    await browser.close();
    server.close();
    process.exit(fail ? 1 : 0);
})();
