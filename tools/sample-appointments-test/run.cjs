/**
 * Sample appointments stay display-only (T183).
 * The samples (Dentist Checkup, Team Standup, ...) are shown only to a signed-out visitor, only after the sign-in state
 * is known, and are never written to localStorage or Firestore. Clear all sticks for a signed-in account.
 * Firebase is replaced by ../reminders-test/fake-firebase-compat.js with authDelay (sign-in state arrives late, like
 * the real SDK) and persist (its documents survive a reload). All data is made up.
 *   NODE_PATH=C:/dev/harness-tools/node_modules node tools/sample-appointments-test/run.cjs [dirWithIndexHtml]
 *   NODE_PATH=... node tools/sample-appointments-test/run.cjs --shots [outDir] [dirWithIndexHtml]   (390 and 375 px)
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '../..');
const argv = process.argv.slice(2);
const SHOTS = argv[0] === '--shots' ? path.resolve(argv[1] || path.join(ROOT, 'docs/screenshots/t183')) : null;
const DIR = path.resolve((SHOTS ? argv[2] : argv[0]) || ROOT);
const FAKE = fs.readFileSync(path.join(ROOT, 'tools/reminders-test/fake-firebase-compat.js'), 'utf8');
const UID = 'test-uid-1';
const SAMPLES = ['Dentist Checkup', 'Team Standup', 'Lunch with Alex', 'Project Deadline', 'Yoga Class'];
const NOW = '2026-12-14T15:00:00Z';

function serve(dir) {
    const server = http.createServer((req, res) => {
        let url = decodeURIComponent(req.url.split('?')[0]);
        if (url === '/') url = '/index.html';
        const file = path.join(dir, url);
        if (!file.startsWith(dir)) { res.writeHead(403); return res.end(); }
        fs.readFile(file, (err, buf) => {
            if (err) { res.writeHead(404); return res.end(''); }
            res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript', 'Cache-Control': 'no-store' });
            res.end(buf);
        });
    });
    return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

const cdnCache = new Map();
let pass = 0, fail = 0, group = '';
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL ' + group + ': ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A user's own appointment, made the way the page makes one (id = Date.now() + Math.random()).
function own(title, daysAhead, hour) {
    const d = new Date(Date.parse(NOW)); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + daysAhead);
    return { id: 1765000000000 + daysAhead + 0.123, title, date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }), time: hour + ':00 AM', dateObj: d.toISOString(), timeHour: hour, sortKey: d.getTime() + hour * 60, raw: title, category: 'work', notes: '', reminder: 'none' };
}
// A sample copy saved by the old page (no sample flag; ids 1-5).
function legacy(id, title, daysAhead) { const a = own(title, daysAhead, 10); a.id = id; return a; }

/** o: { user (uid|null), docs, seedLocal (appointments array put in exilirCalendarAppts before the first load), authDelay } */
async function newPage(browser, base, o = {}) {
    const width = o.width || 1280, phone = width < 600;
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 1000 }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone, timezoneId: 'UTC', acceptDownloads: true });
    await context.route((u) => !u.href.startsWith(base), async (route) => {
        const url = route.request().url();
        if (/gstatic\.com\/firebasejs\/.*firebase-app-compat\.js/.test(url)) return route.fulfill({ contentType: 'text/javascript', body: FAKE });
        if (/gstatic\.com\/firebasejs\//.test(url)) return route.fulfill({ contentType: 'text/javascript', body: '' });
        if (o.fonts && /fonts\.(googleapis|gstatic)\.com/.test(url)) return route.continue();
        if (/cdnjs\.cloudflare\.com/.test(url)) {
            if (!cdnCache.has(url)) { const resp = await route.fetch(); cdnCache.set(url, await resp.body()); }
            return route.fulfill({ contentType: 'text/javascript', body: cdnCache.get(url) });
        }
        return route.abort();
    });
    const cfg = { user: o.user === undefined ? { uid: UID } : o.user, signInAs: { uid: UID }, docs: o.docs || {}, persist: true, authDelay: o.authDelay == null ? 900 : o.authDelay };
    await context.addInitScript(([c, seed, samples]) => {
        window.__FAKE = c;
        if (!localStorage.getItem('__seeded')) { localStorage.setItem('__seeded', '1'); if (seed) localStorage.setItem('exilirCalendarAppts', JSON.stringify(seed)); }
        // Note when the sign-in state arrives and when a sample first shows on screen
        window.__sampleAt = 0; window.__authAt = 0;
        let seq = 0; // order of events (the page clock is fixed, so no timestamps)
        const iv = setInterval(() => { if (!window.__sampleAt && document.body && samples.some((s) => document.body.innerText.includes(s))) window.__sampleAt = ++seq; }, 30);
        const wrap = () => { if (!window.firebase || !window.firebase.auth || window.firebase.auth.__wrapped) return; const a = window.firebase.auth(); const on = a.onAuthStateChanged; a.onAuthStateChanged = (cb) => on.call(a, (u) => { if (!window.__authAt) window.__authAt = ++seq; cb(u); }); window.firebase.auth.__wrapped = true; };
        document.addEventListener('readystatechange', wrap);
        const iv2 = setInterval(() => { wrap(); if (window.firebase && window.firebase.auth && window.firebase.auth.__wrapped) clearInterval(iv2); }, 1);
    }, [cfg, o.seedLocal || null, SAMPLES]);
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(NOW));
    return { context, page };
}
async function load(page, base, reload) {
    if (reload) await page.reload({ waitUntil: 'load' }); else await page.goto(base + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('h1'), null, { timeout: 15000 }).catch(() => {});
    await sleep(3200); // past sign-in and the 1 s save delay
}
const state = (page) => page.evaluate((samples) => {
    const body = document.body.innerText;
    let local = null; try { local = localStorage.getItem('exilirCalendarAppts'); } catch (e) {}
    const docs = JSON.parse(localStorage.getItem('__fakeDocs') || '{}');
    return {
        shown: samples.filter((s) => body.includes(s)), body,
        local, localHasSample: !!local && (samples.some((s) => local.includes(s)) || local.includes('"sample"')),
        writes: window.__writes || [], docs, sampleAt: window.__sampleAt, authAt: window.__authAt,
        empty: body.includes('No appointments yet'),
    };
}, SAMPLES);
const sampleWrites = (st) => st.writes.filter((w) => SAMPLES.some((s) => JSON.stringify(w).includes(s)) || JSON.stringify(w).includes('\\"sample\\"'));

async function run(browser, base) {
    group = 'signed out';
    {
        const { context, page } = await newPage(browser, base, { user: null });
        await load(page, base);
        let st = await state(page);
        check(st.shown.length >= 3 && st.body.includes('5 appointments'), 'samples are shown to a signed-out visitor (' + st.shown.length + ' titles visible)');
        check(st.authAt > 0 && st.sampleAt >= st.authAt, 'samples appear only after the sign-in state is known (auth #' + st.authAt + ', samples #' + st.sampleAt + ')');
        check(st.local === null, 'samples are not saved to localStorage: ' + String(st.local).slice(0, 60));
        await page.fill('input[placeholder="Dentist, Meeting..."]', 'Visit the bike shop tomorrow');
        await page.fill('input[placeholder="5:00pm"]', '11:00am');
        await page.locator('button', { hasText: /^Add$/ }).click();
        await sleep(600);
        st = await state(page);
        const kept = JSON.parse(st.local || '[]');
        check(kept.length === 1 && kept[0].title === 'Visit the bike shop', 'only the own appointment is saved to localStorage (' + kept.map((a) => a.title).join(', ') + ')');
        check(!st.localHasSample, 'no sample in localStorage after adding one');
        await load(page, base, true);
        st = await state(page);
        check(st.body.includes('Visit the bike shop') && st.shown.length === 0, 'after a reload: the own appointment, no samples');
        await context.close();
    }

    group = 'signed in, empty account';
    {
        const { context, page } = await newPage(browser, base, { docs: { ['calendars/' + UID]: { appointments: '[]' } } });
        await load(page, base);
        let st = await state(page);
        check(st.sampleAt === 0, 'a signed-in user never sees a sample (seen: ' + st.sampleAt + ')');
        check(st.empty, 'the empty account shows "No appointments yet"');
        check(sampleWrites(st).length === 0, 'no sample in any Firestore write: ' + sampleWrites(st).map((w) => w.path).join(','));
        check(!st.localHasSample, 'no sample in localStorage');
        await load(page, base, true);
        st = await state(page);
        check(st.sampleAt === 0 && st.empty && sampleWrites(st).length === 0, 'still empty after a reload, nothing uploaded');
        await context.close();
    }

    group = 'old samples in localStorage';
    {
        const seed = [legacy(5, 'Yoga Class', 1), legacy(1, 'Dentist Checkup', 2), own('Pay the water bill', 4, 9), legacy(2, 'Team Standup', 3)];
        const { context, page } = await newPage(browser, base, { docs: {}, seedLocal: seed });
        await load(page, base);
        const st = await state(page);
        const up = JSON.parse((st.docs['calendars/' + UID] || {}).appointments || '[]');
        check(up.length === 1 && up[0].title === 'Pay the water bill', 'sign-in uploads only the user\'s own appointment (' + up.map((a) => a.title).join(', ') + ')');
        check(st.sampleAt === 0 && st.body.includes('Pay the water bill'), 'only the own appointment is shown');
        check(sampleWrites(st).length === 0 && !st.localHasSample, 'old sample copies are not uploaded and are dropped from localStorage');
        await context.close();
        const only = await newPage(browser, base, { docs: {}, seedLocal: [legacy(5, 'Yoga Class', 1), legacy(3, 'Lunch with Alex', 5)] });
        await load(only.page, base);
        const s2 = await state(only.page);
        check(sampleWrites(s2).length === 0 && s2.sampleAt === 0 && s2.empty && s2.local === null, 'only old sample copies: nothing uploaded, nothing shown, localStorage cleared');
        await only.context.close();
    }

    group = 'Clear all';
    {
        const mine = [own('Call the plumber', 1, 9), own('Team retro', 2, 10)];
        const { context, page } = await newPage(browser, base, { docs: { ['calendars/' + UID]: { appointments: JSON.stringify(mine) } } });
        await load(page, base);
        let st = await state(page);
        check(st.body.includes('Call the plumber') && st.sampleAt === 0, 'the account\'s appointments load, no samples');
        await page.locator('button', { hasText: /^Clear all$/ }).click();
        await sleep(1800);
        st = await state(page);
        check((st.docs['calendars/' + UID] || {}).appointments === '[]', 'Clear all saves an empty list');
        await load(page, base, true);
        st = await state(page);
        check(st.empty && st.sampleAt === 0, 'Clear all, then reload: still empty, no samples');
        check((st.docs['calendars/' + UID] || {}).appointments === '[]' && sampleWrites(st).length === 0, 'nothing was uploaded on reload');
        await load(page, base, true);
        st = await state(page);
        check(st.empty && (st.docs['calendars/' + UID] || {}).appointments === '[]', 'a second reload: still empty');
        await context.close();
    }

    group = 'signing in from the samples';
    {
        const { context, page } = await newPage(browser, base, { user: null, docs: {} });
        await load(page, base);
        let st = await state(page);
        check(st.body.includes('5 appointments'), 'samples shown while signed out');
        await page.locator('button', { hasText: 'Sign in with Google' }).first().click();
        await sleep(2500);
        st = await state(page);
        check(st.shown.length === 0 && st.empty, 'after sign-in the samples are gone (' + st.shown.join(', ') + ')');
        check(sampleWrites(st).length === 0, 'no sample uploaded on sign-in');
        check(!(st.docs['calendars/' + UID] || {}).appointments || (st.docs['calendars/' + UID] || {}).appointments === '[]', 'the account has no appointments');
        await context.close();
    }

    group = 'account with appointments';
    {
        const mine = [own('Dentist follow-up', 3, 8)];
        const { context, page } = await newPage(browser, base, { docs: { ['calendars/' + UID]: { appointments: JSON.stringify(mine) } }, seedLocal: mine });
        await load(page, base);
        const st = await state(page);
        check(st.body.includes('Dentist follow-up') && st.sampleAt === 0, 'own appointments shown, no samples');
        const up = JSON.parse((st.docs['calendars/' + UID] || {}).appointments || '[]');
        check(up.length === 1 && up[0].title === 'Dentist follow-up', 'the account is unchanged');
        await context.close();
    }
}

async function shots(browser, base) {
    fs.mkdirSync(SHOTS, { recursive: true });
    const fits = async (page, name) => { const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth })); check(m.sw <= m.vw, name + ': nothing wider than the screen (' + m.sw + ' > ' + m.vw + ')'); };
    for (const width of [390, 375]) {
        group = 'shots ' + width;
        let s = await newPage(browser, base, { width, fonts: true, docs: { ['calendars/' + UID]: { appointments: '[]' } } });
        await load(s.page, base); await load(s.page, base, true);
        let st = await state(s.page);
        check(st.empty && st.sampleAt === 0, 'signed in, empty account after reload: no samples');
        await fits(s.page, 'signed-in-empty');
        await s.page.screenshot({ path: path.join(SHOTS, 'signed-in-empty-after-reload-' + width + '.png'), fullPage: true });
        await s.context.close();
        s = await newPage(browser, base, { width, fonts: true, user: null });
        await load(s.page, base);
        st = await state(s.page);
        check(st.body.includes('5 appointments') && st.local === null, 'signed out, first visit: samples shown, nothing saved');
        await fits(s.page, 'signed-out-samples');
        await s.page.screenshot({ path: path.join(SHOTS, 'signed-out-first-visit-samples-' + width + '.png'), fullPage: true });
        await s.context.close();
    }
}

(async () => {
    const server = await serve(DIR);
    const base = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try { console.log((SHOTS ? 'Screenshots of ' : 'Testing ') + path.join(DIR, 'index.html')); if (SHOTS) await shots(browser, base); else await run(browser, base); }
    catch (e) { console.log('ERROR ' + (e && e.stack || e)); fail++; }
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    await browser.close(); server.close();
    process.exit(fail ? 1 : 0);
})();
