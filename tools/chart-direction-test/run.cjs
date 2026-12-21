/**
 * The Chart card reads left to right (T185): TODAY on the left, future appointments to its right in date order.
 * Checks the TODAY line, the dots, the date labels under them, the filled area and the tap-a-dot details.
 * Firebase is replaced by ../reminders-test/fake-firebase-compat.js; the account holds a few made-up appointments.
 *   NODE_PATH=C:/dev/harness-tools/node_modules node tools/chart-direction-test/run.cjs [dirWithIndexHtml]
 *   NODE_PATH=... node tools/chart-direction-test/run.cjs --shots [outDir] [dirWithIndexHtml]   (1440 and 390, light and dark)
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '../..');
const argv = process.argv.slice(2);
const SHOTS = argv[0] === '--shots' ? path.resolve(argv[1] || path.join(ROOT, 'docs/screenshots/t185')) : null;
const DIR = path.resolve((SHOTS ? argv[2] : argv[0]) || ROOT);
const FAKE = fs.readFileSync(path.join(ROOT, 'tools/reminders-test/fake-firebase-compat.js'), 'utf8');
const UID = 'test-uid-1';
const NOW = '2026-12-14T15:00:00Z'; // timezone UTC: today is Mon, Dec 14 2026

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

// Appointments as the page stores them (made up). Stored out of order on purpose.
function appt(n, title, daysAhead, hour, min) {
    const d = new Date(Date.parse(NOW)); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + daysAhead);
    const h12 = ((hour + 11) % 12) + 1, ap = hour < 12 ? 'AM' : 'PM';
    return { id: 1765000000000 + n + 0.25, title, date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }), time: h12 + ':' + String(min).padStart(2, '0') + ' ' + ap, dateObj: d.toISOString(), timeHour: hour + min / 60, sortKey: d.getTime() + hour * 60 + min, raw: title, category: 'work', notes: '', reminder: 'none' };
}
const APPTS = [appt(3, 'Quarterly review', 9, 11, 0), appt(1, 'Dentist visit', 2, 9, 0), appt(4, 'Flight home', 14, 16, 30), appt(2, 'Team lunch', 5, 12, 30)];
const IN_ORDER = APPTS.slice().sort((a, b) => Date.parse(a.dateObj) - Date.parse(b.dateObj));
const LABELS = IN_ORDER.map((a) => new Date(a.dateObj).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }));

const cdnCache = new Map();
let pass = 0, fail = 0, group = '';
const check = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL ' + group + ': ' + msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(browser, base, o = {}) {
    const width = o.width || 1280, phone = width < 600;
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 1000 }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone, timezoneId: 'UTC' });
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
    const cfg = { user: { uid: UID }, docs: { ['calendars/' + UID]: { appointments: JSON.stringify(APPTS) } }, authDelay: 300 };
    await context.addInitScript(([c, dark]) => { window.__FAKE = c; if (dark) try { localStorage.setItem('exilirCalendarDark', 'true'); } catch (e) {} }, [cfg, !!o.dark]);
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(base + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('svg[viewBox="0 0 600 280"]'), null, { timeout: 15000 }).catch(() => {});
    await sleep(800);
    return { context, page };
}

// Positions in the chart's own coordinates (viewBox 600 x 280)
const chart = (page) => page.evaluate(() => {
    const svg = document.querySelector('svg[viewBox="0 0 600 280"]');
    if (!svg) return null;
    const today = [...svg.querySelectorAll('line')].find((l) => l.getAttribute('stroke') === '#ef4444');
    const todayText = [...svg.querySelectorAll('text')].find((t) => t.textContent === 'TODAY');
    const groups = [...svg.querySelectorAll('g')].filter((g) => g.querySelector('circle[fill="#2d3748"]'));
    const dots = groups.map((g) => ({ x: +g.querySelector('circle[fill="#2d3748"]').getAttribute('cx'), label: g.querySelector('text').textContent, labelX: +g.querySelector('text').getAttribute('x') }));
    const paths = [...svg.querySelectorAll('path')];
    const area = paths.find((p) => p.getAttribute('fill') === 'url(#areaGrad)'), line = paths.find((p) => p.getAttribute('stroke') === '#f5c542');
    const xs = (d) => (d || '').match(/[ML] [\d.-]+/g) || [];
    return { todayX: today ? +today.getAttribute('x1') : null, todayTextX: todayText ? +todayText.getAttribute('x') : null, dots, lineStart: line ? +line.getAttribute('d').match(/^M ([\d.-]+)/)[1] : null, lineEnd: line ? +line.getAttribute('d').trim().split(/[ ,]/).slice(-2)[0] : null, areaXs: area ? xs(area.getAttribute('d')).map((s) => +s.split(' ')[1]) : [] };
});

async function run(browser, base) {
    group = 'chart';
    const { context, page } = await open(browser, base);
    const c = await chart(page);
    check(!!c, 'the Chart card is drawn');
    if (c) {
        const xs = c.dots.map((d) => d.x);
        check(c.dots.length === 4, 'four dots (' + c.dots.length + ')');
        check(JSON.stringify(c.dots.map((d) => d.label)) === JSON.stringify(LABELS), 'dots are in date order: ' + c.dots.map((d) => d.label).join(', '));
        check(xs.every((x, i) => i === 0 || x > xs[i - 1]), 'dot x grows with the date: ' + xs.map((x) => x.toFixed(0)).join(' < '));
        check(c.todayX !== null && xs.every((x) => c.todayX < x), 'TODAY (x ' + (c.todayX || 0).toFixed(0) + ') is left of every dot');
        check(c.todayTextX === c.todayX, 'the TODAY label sits on the TODAY line');
        check(c.todayX >= 55 && c.todayX < 55 + 540 * 0.2, 'TODAY is near the left edge of the plot');
        check(xs[xs.length - 1] > 55 + 540 * 0.8, 'the latest appointment is near the right edge');
        check(c.dots.every((d) => d.labelX === d.x), 'each date label sits under its dot');
        const sorted = c.dots.slice().sort((a, b) => a.labelX - b.labelX).map((d) => d.label);
        check(JSON.stringify(sorted) === JSON.stringify(LABELS), 'date labels read left to right in date order: ' + sorted.join(', '));
        check(c.lineStart === xs[0] && c.lineEnd === xs[xs.length - 1], 'the line runs from the earliest dot (left) to the latest (right)');
        const a = c.areaXs;
        check(a.length >= 3 && a[0] === xs[0] && a.includes(xs[xs.length - 1]) && Math.min(...a) === xs[0] && Math.max(...a) === xs[xs.length - 1], 'the filled area spans the earliest dot to the latest dot: ' + a.map((x) => x.toFixed(0)).join(','));
        // tap-a-dot details: each dot opens its own appointment
        for (let i = 0; i < 4; i++) {
            await page.evaluate((k) => { const gs = [...document.querySelectorAll('svg[viewBox="0 0 600 280"] g')].filter((g) => g.querySelector('circle[fill="#2d3748"]')); gs[k].dispatchEvent(new MouseEvent('click', { bubbles: true })); }, i);
            await sleep(150);
            const tip = await page.evaluate(() => { const svg = document.querySelector('svg[viewBox="0 0 600 280"]'); const r = [...svg.querySelectorAll('rect')].find((x) => x.getAttribute('stroke') === '#f5c542'); if (!r) return null; const g = r.parentNode; return { x: +r.getAttribute('x'), w: +r.getAttribute('width'), texts: [...g.querySelectorAll('text')].map((t) => t.textContent) }; });
            const want = IN_ORDER[i];
            const inside = tip && tip.x >= 0 && tip.x + tip.w <= 600, centred = tip && Math.abs(tip.x + tip.w / 2 - xs[i]) < 0.01;
            check(tip && tip.texts[0] === want.title && tip.texts[1].startsWith(LABELS[i]) && inside && (centred || tip.x === 4 || tip.x + tip.w === 596), 'tap dot ' + (i + 1) + ': details for "' + want.title + '", centred on that dot unless that would cross the edge (T186), inside the chart' + (tip ? ' (' + tip.x.toFixed(0) + '..' + (tip.x + tip.w).toFixed(0) + ')' : ''));
            await page.evaluate((k) => { const gs = [...document.querySelectorAll('svg[viewBox="0 0 600 280"] g')].filter((g) => g.querySelector('circle[fill="#2d3748"]')); gs[k].dispatchEvent(new MouseEvent('click', { bubbles: true })); }, i);
            await sleep(100);
        }
    }
    await context.close();
}

async function shots(browser, base) {
    fs.mkdirSync(SHOTS, { recursive: true });
    for (const dark of [false, true]) for (const width of [1440, 390]) {
        group = 'shots';
        const { context, page } = await open(browser, base, { width, dark, fonts: true });
        const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
        check(m.sw <= m.vw, (dark ? 'dark ' : 'light ') + width + ': nothing wider than the screen');
        const card = page.locator('svg[viewBox="0 0 600 280"]').locator('xpath=../..');
        const name = 'chart-' + (dark ? 'dark' : 'light') + '-' + width + '.png';
        await card.screenshot({ path: path.join(SHOTS, name) });
        console.log('  ' + name);
        await context.close();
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
