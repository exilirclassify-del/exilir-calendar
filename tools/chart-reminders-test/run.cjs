/**
 * The Chart card also plots the Exilir Classify reminders (T188), read only.
 * Own appointments: yellow dots joined by the line and the filled area. Classify reminders: green dots, not joined.
 * All-day reminders sit on an "All day" row at the top. The next 8 items of both kinds from today, in date order.
 * Firebase is replaced by ../reminders-test/fake-firebase-compat.js and the reminder link is answered by route
 * interception; every appointment, reminder, name, id and token here is made up.
 *   NODE_PATH=C:/dev/harness-tools/node_modules node tools/chart-reminders-test/run.cjs [dirWithIndexHtml]
 *   NODE_PATH=... node tools/chart-reminders-test/run.cjs --shots [outDir] [dirWithIndexHtml]
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '../..');
const argv = process.argv.slice(2);
const SHOTS = argv[0] === '--shots' ? path.resolve(argv[1] || path.join(ROOT, 'docs/screenshots/t188')) : null;
const DIR = path.resolve((SHOTS ? argv[2] : argv[0]) || ROOT);
const FAKE = fs.readFileSync(path.join(ROOT, 'tools/reminders-test/fake-firebase-compat.js'), 'utf8');
const UID = 'test-uid-1';
const TK = '0123456789abcdef0123456789abcdef01234567';
const NOW = '2026-12-14T15:00:00Z'; // timezone UTC: today is Mon, Dec 14 2026
const DIR_URL = 'https://exilir.net/classify/app/contact-directory.html';
const GREEN = '#2dd4bf'; // inside the Chart card (dark in both themes) reminders use the bright green
const BELL = { light: '#0f766e', dark: '#2dd4bf' }; // the bell green elsewhere on the page (clsColor)
const YELLOW = '#f5c542';

function appt(n, title, daysAhead, hour, min) {
    const d = new Date(Date.parse(NOW)); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + daysAhead);
    const h12 = ((hour + 11) % 12) + 1, ap = hour < 12 ? 'AM' : 'PM';
    return { id: 1765000000000 + n + 0.25, title, date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }), time: h12 + ':' + String(min).padStart(2, '0') + ' ' + ap, dateObj: d.toISOString(), timeHour: hour + min / 60, sortKey: d.getTime() + hour * 60 + min, raw: title, category: 'work', notes: '', reminder: 'none' };
}
const APPTS = [appt(3, 'Quarterly review', 9, 11, 0), appt(1, 'Dentist visit', 2, 9, 0), appt(2, 'Team lunch', 5, 12, 30), appt(9, 'Old meeting', -4, 10, 0)];
const it = (o) => Object.assign({ repeat: 'none', projected: false, time: null, contact: '', note: '' }, o);
const ITEMS = [
    it({ id: 'r3', contactId: 'c_gamma3', contact: 'Lee Placeholder', date: '2026-12-12', time: '09:30', note: 'Past, not plotted' }),
    it({ id: 'r1', contactId: 'c_alpha1', contact: 'Pat Example', date: '2026-12-15', note: 'Send the invoice', repeat: 'weekly' }),
    it({ id: 'r2', contactId: 'c_beta2', contact: 'Sam Sample', date: '2026-12-17', time: '14:15', note: 'Call about the quote' }),
    it({ id: 'r4', contactId: null, contact: '', date: '2026-12-19', time: '08:00', note: 'Renew the parking permit' }),
    it({ id: 'r1-p1', contactId: 'c_alpha1', contact: 'Pat Example', date: '2026-12-22', note: 'Send the invoice', repeat: 'weekly', projected: true }),
    it({ id: 'r1-p2', contactId: 'c_alpha1', contact: 'Pat Example', date: '2026-12-29', note: 'Send the invoice', repeat: 'weekly', projected: true }),
    it({ id: 'r6', contactId: 'c_zeta6', contact: 'Max Mock', date: '2027-01-05', time: '10:00', note: 'Ninth item, not plotted' }),
];
const FEED = { v: 1, today: '2026-12-14', from: '2026-11-13', to: '2027-12-19', overdue: 0, truncated: false, items: ITEMS };
// What the chart should show, in order (the 9th item, Jan 5, is left for "see calendar for more")
const WANT = [
    { k: 'reminder', label: 'Dec 15', allDay: true, lines: ['Pat Example', 'Send the invoice', 'Tue, Dec 15'], link: DIR_URL + '?view=c_alpha1' },
    { k: 'appointment', label: 'Dec 16', lines: ['Dentist visit', 'Dec 16 \u00B7 9:00 AM'] },
    { k: 'reminder', label: 'Dec 17', lines: ['Sam Sample', 'Call about the quote', 'Thu, Dec 17 \u00B7 2:15 PM'], link: DIR_URL + '?view=c_beta2' },
    { k: 'reminder', label: 'Dec 19', lines: ['Renew the parking permit', 'Sat, Dec 19 \u00B7 8:00 AM'], link: null },
    { k: 'appointment', label: 'Dec 19', lines: ['Team lunch', 'Dec 19 \u00B7 12:30 PM'] },
    { k: 'reminder', label: 'Dec 22', allDay: true, lines: ['Pat Example', 'Send the invoice', 'Tue, Dec 22'], link: DIR_URL + '?view=c_alpha1' },
    { k: 'appointment', label: 'Dec 23', lines: ['Quarterly review', 'Dec 23 \u00B7 11:00 AM'] },
    { k: 'reminder', label: 'Dec 29', allDay: true, lines: ['Pat Example', 'Send the invoice', 'Tue, Dec 29'], link: DIR_URL + '?view=c_alpha1' },
];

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

/** o: { width, dark, fonts, appts (list), connected (bool), items (feed items) } */
async function open(browser, base, o = {}) {
    const width = o.width || 1280, phone = width < 600;
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 1000 }, deviceScaleFactor: 1, isMobile: phone, hasTouch: phone, timezoneId: 'UTC' });
    const st = { feedReqs: 0 };
    await context.route((u) => !u.href.startsWith(base), async (route) => {
        const url = route.request().url();
        if (/gstatic\.com\/firebasejs\/.*firebase-app-compat\.js/.test(url)) return route.fulfill({ contentType: 'text/javascript', body: FAKE });
        if (/gstatic\.com\/firebasejs\//.test(url)) return route.fulfill({ contentType: 'text/javascript', body: '' });
        if (url.startsWith('https://exilir.net/api/reminder-feed/')) {
            st.feedReqs++;
            return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(Object.assign({}, FEED, { items: o.items || ITEMS })) });
        }
        if (o.fonts && /fonts\.(googleapis|gstatic)\.com/.test(url)) return route.continue();
        if (/cdnjs\.cloudflare\.com/.test(url)) {
            if (!cdnCache.has(url)) { const resp = await route.fetch(); cdnCache.set(url, await resp.body()); }
            return route.fulfill({ contentType: 'text/javascript', body: cdnCache.get(url) });
        }
        return route.abort();
    });
    const doc = { appointments: JSON.stringify(o.appts === undefined ? APPTS : o.appts) };
    if (o.connected !== false) doc.classifyFeed = TK;
    const cfg = { user: { uid: UID }, docs: { ['calendars/' + UID]: doc }, authDelay: 200 };
    await context.addInitScript(([c, dark]) => { window.__FAKE = c; if (dark) try { localStorage.setItem('exilirCalendarDark', 'true'); } catch (e) {} }, [cfg, !!o.dark]);
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(base + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('h1') && document.querySelector('h1').textContent.includes('Exilir Calendar'), null, { timeout: 15000 }).catch(() => {});
    if (o.connected !== false) await page.waitForFunction(() => document.querySelector('[data-cls="card"]') && !document.querySelector('[data-cls="card"]').innerText.includes('Loading reminders'), null, { timeout: 10000 }).catch(() => {});
    await sleep(900);
    return { context, page, st };
}

// The chart in its own coordinates (viewBox 600 x 280)
const chart = (page) => page.evaluate(() => {
    const svg = document.querySelector('svg[viewBox="0 0 600 280"]');
    if (!svg) return null;
    const card = svg.closest('div').parentNode;
    const today = [...svg.querySelectorAll('line')].find((l) => l.getAttribute('stroke') === '#ef4444');
    const dots = [...svg.querySelectorAll('g[data-chart="appointment"],g[data-chart="reminder"]')].map((g) => { const c = g.querySelectorAll('circle')[1]; return { k: g.getAttribute('data-chart'), x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), stroke: c.getAttribute('stroke'), fill: g.querySelectorAll('circle')[2].getAttribute('fill') }; });
    const paths = [...svg.querySelectorAll('path')];
    const line = paths.find((p) => p.getAttribute('stroke') === '#f5c542'), area = paths.find((p) => p.getAttribute('fill') === 'url(#areaGrad)');
    // the points the line goes through: M x y, then the end point of every C
    const linePts = line ? (() => { const d = line.getAttribute('d'); const out = []; const m = d.match(/^M ([\d.-]+) ([\d.-]+)/); out.push([+m[1], +m[2]]); for (const c of d.matchAll(/C [\d.-]+ [\d.-]+,[\d.-]+ [\d.-]+,([\d.-]+) ([\d.-]+)/g)) out.push([+c[1], +c[2]]); return out; })() : [];
    const areaXs = area ? (area.getAttribute('d').match(/[ML] [\d.-]+/g) || []).map((s) => +s.split(' ')[1]) : [];
    const ticks = [...svg.querySelectorAll('text')].filter((x) => /^\d+(am|pm)$/.test(x.textContent)).map((x) => ({ v: x.textContent, y: +x.getAttribute('y') - 4 }));
    const allDay = svg.querySelector('[data-chart="all-day"]');
    const legend = card.querySelector('[data-chart="legend"]');
    const more = [...card.querySelectorAll('div')].map((d) => d.innerText).find((s) => /^Showing \d+ of \d+/.test(s || '')) || null;
    return {
        todayX: today ? +today.getAttribute('x1') : null, dots, linePts, areaXs, ticks,
        allDayY: allDay ? +allDay.querySelector('line').getAttribute('y1') : null, allDayText: allDay ? allDay.querySelector('text').textContent : null,
        labels: [...svg.querySelectorAll('text[data-chart="date"]')].map((x) => ({ v: x.textContent, x: +x.getAttribute('x') })),
        legend: legend ? { text: legend.innerText, colors: [...legend.querySelectorAll('span span')].map((s) => getComputedStyle(s).backgroundColor) } : null,
        more,
    };
});
const tap = (page, i) => page.evaluate((k) => { const gs = document.querySelectorAll('svg[viewBox="0 0 600 280"] g[data-chart="appointment"],svg[viewBox="0 0 600 280"] g[data-chart="reminder"]'); gs[k].dispatchEvent(new MouseEvent('click', { bubbles: true })); }, i);
const details = (page) => page.evaluate(() => {
    const g = document.querySelector('svg[viewBox="0 0 600 280"] g[data-chart="details"]');
    if (!g) return null;
    const r = g.querySelector('rect'), a = g.querySelector('a');
    return { x: +r.getAttribute('x'), y: +r.getAttribute('y'), w: +r.getAttribute('width'), h: +r.getAttribute('height'), stroke: r.getAttribute('stroke'), lines: [...g.querySelectorAll(':scope > text')].map((t) => ({ v: t.textContent, y: +t.getAttribute('y') })), link: a ? { href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel'), text: a.textContent, y: +a.querySelector('text').getAttribute('y') } : null };
});
const rgb = (hex) => 'rgb(' + [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')';

async function run(browser, base) {
    for (const dark of [false, true]) {
        group = (dark ? 'dark' : 'light') + ' both kinds';
        const green = GREEN;
        const { context, page, st } = await open(browser, base, { dark });
        const c = await chart(page);
        check(st.feedReqs >= 1, 'the reminders were loaded');
        check(!!c, 'the Chart card is drawn');
        if (!c) { await context.close(); continue; }
        check(c.dots.length === 8, '8 dots, the next 8 items (' + c.dots.length + ')');
        check(JSON.stringify(c.dots.map((d) => d.k)) === JSON.stringify(WANT.map((w) => w.k)), 'both kinds in date order: ' + c.dots.map((d) => d.k[0]).join(''));
        const xs = c.dots.map((d) => d.x);
        check(xs.every((x, i) => i === 0 || x >= xs[i - 1]) && xs[3] === xs[4] && xs.every((x, i) => i === 0 || i === 4 || x > xs[i - 1]), 'x grows with the date, same day same x: ' + xs.map((x) => x.toFixed(0)).join(' '));
        check(c.todayX !== null && xs.every((x) => c.todayX < x), 'TODAY is left of every dot');
        check(JSON.stringify(c.labels.map((l) => l.v)) === JSON.stringify(['Dec 15', 'Dec 16', 'Dec 17', 'Dec 19', 'Dec 22', 'Dec 23', 'Dec 29']), 'one date label per day, left to right: ' + c.labels.map((l) => l.v).join(', '));
        check(!c.labels.some((l) => l.v === 'Dec 10' || l.v === 'Dec 12' || l.v === 'Jan 5'), 'past items and the 9th item are not plotted');
        check(c.more === 'Showing 8 of 9 \u2014 see calendar for more', '"Showing 8 of 9" (' + c.more + ')');
        const rs = c.dots.filter((d) => d.k === 'reminder'), as = c.dots.filter((d) => d.k === 'appointment');
        check(rs.every((d) => d.stroke === green && d.fill === green), 'reminder dots and rings are ' + green);
        check(rs.length === 5 && rs.every((d) => d.stroke === '#2dd4bf' && d.fill === '#2dd4bf'), (dark ? 'dark' : 'light') + ': the reminder dot colour inside the chart is #2dd4bf');
        const bell = await page.evaluate(() => { const s = document.querySelector('[data-cls="card"] svg'); return s ? s.getAttribute('fill') : null; });
        check(bell === (dark ? BELL.dark : BELL.light), 'the bell green outside the chart is unchanged (' + bell + ')');
        check(as.every((d) => d.stroke === YELLOW && d.fill === YELLOW), 'appointment dots stay yellow');
        // the line and the area: appointments only
        check(c.linePts.length === 3 && c.linePts.every((p, i) => as[i] && p[0] === as[i].x && p[1] === as[i].y), 'the yellow line goes through the 3 appointments only');
        check(!rs.some((d) => c.linePts.some((p) => p[0] === d.x && p[1] === d.y)), 'no green dot is on the line');
        check(c.areaXs.length >= 3 && Math.min(...c.areaXs) === as[0].x && as[2] && Math.max(...c.areaXs) === as[2].x, 'the filled area spans the first to the last appointment');
        // all day on the top row, timed reminders at their time
        const ad = c.dots.filter((d, i) => WANT[i].allDay);
        check(c.allDayText === 'All day' && ad.length === 3 && ad.every((d) => d.y === c.allDayY), 'all-day reminders sit on the "All day" row');
        const topTick = Math.min(...c.ticks.map((t) => t.y));
        check(c.allDayY < topTick, 'the "All day" row is above the latest hour (' + c.allDayY + ' < ' + topTick + ')');
        const tickY = (v) => (c.ticks.find((t) => t.v === v) || {}).y;
        check(c.ticks.some((t) => t.v === '7am') && c.ticks.some((t) => t.v === '3pm'), 'the hours cover 8:00 AM to 2:15 PM: ' + c.ticks.map((t) => t.v).join(' '));
        check(Math.abs(c.dots[3].y - tickY('8am')) < 0.01, 'the 8:00 AM reminder sits on 8am');
        check(c.dots[2].y < tickY('2pm') && c.dots[2].y > tickY('3pm'), 'the 2:15 PM reminder sits between 2pm and 3pm');
        check(Math.abs(c.dots[1].y - tickY('9am')) < 0.01, 'the 9:00 AM appointment sits on 9am');
        // legend
        check(c.legend && /Appointment/.test(c.legend.text) && /Exilir Classify reminder/.test(c.legend.text) && c.legend.colors[0] === rgb(YELLOW) && c.legend.colors[1] === rgb(green), 'legend: yellow = Appointment, green = Exilir Classify reminder');
        // tap every dot
        for (let i = 0; i < 8; i++) {
            await tap(page, i); await sleep(120);
            const d = await details(page), w = WANT[i];
            const inside = d && d.x >= 0 && d.y >= 0 && d.x + d.w <= 600 && d.y + d.h <= 280;
            check(inside, 'dot ' + (i + 1) + ' (' + w.k + ' ' + w.label + '): details inside the chart' + (d ? ' (' + d.x.toFixed(0) + '..' + (d.x + d.w).toFixed(0) + ', ' + d.y.toFixed(0) + '..' + (d.y + d.h).toFixed(0) + ')' : ''));
            check(d && JSON.stringify(d.lines.map((l) => l.v)) === JSON.stringify(w.lines), 'dot ' + (i + 1) + ': details read ' + JSON.stringify(w.lines) + (d ? ' (got ' + JSON.stringify(d.lines.map((l) => l.v)) + ')' : ''));
            if (w.k === 'reminder') {
                check(d && d.stroke === green, 'dot ' + (i + 1) + ': green box');
                if (w.link) check(d && d.link && d.link.href === w.link && d.link.target === '_blank' && /noopener/.test(d.link.rel) && d.link.text === 'Open in Exilir Classify' && d.link.y < d.y + d.h, 'dot ' + (i + 1) + ': "Open in Exilir Classify" opens the contact in a new tab');
                else check(d && !d.link, 'dot ' + (i + 1) + ': no link without a contact');
            } else check(d && d.stroke === YELLOW && !d.link, 'dot ' + (i + 1) + ': yellow box, no link');
            await tap(page, i); await sleep(80);
            check(!(await details(page)), 'dot ' + (i + 1) + ': a second tap closes the details');
        }
        if (!dark) {
            // the right-most box (T186) and nothing is written
            // the page's own saves (the sync link, own appointments) carry no reminder: the chart only reads them
            const ws = await page.evaluate(() => JSON.stringify(window.__writes || []));
            check(!['Pat Example', 'Sam Sample', 'Send the invoice', 'Call about the quote', 'parking permit', 'c_alpha1', 'c_beta2', TK].some((x) => ws.includes(x)), 'no reminder is saved anywhere');
            const own = APPTS.map((x) => x.title), saved = JSON.parse(ws).filter((w) => /appointments/.test(Object.keys(w.data || {}).join())).map((w) => JSON.parse(w.data.appointments).map((x) => x.title));
            check(saved.length > 0 && saved.every((l) => l.every((x) => own.includes(x))), 'saved appointments are own appointments only: ' + saved.map((l) => l.join('/')).join(' ; '));
            // Disconnect removes the green dots and the legend, keeps the appointments
            group = 'disconnect';
            await page.locator('[data-cls="card"] button', { hasText: 'Disconnect' }).first().click().catch(() => {});
            await sleep(200);
            await page.locator('[data-cls="card"] button', { hasText: 'Disconnect' }).last().click().catch(() => {});
            await sleep(700);
            const g = await chart(page);
            check(!(await page.$('[data-cls="card"]')), 'the reminders card is gone');
            check(g && g.dots.length === 3 && g.dots.every((d) => d.k === 'appointment'), 'only the 3 appointment dots remain (' + (g ? g.dots.map((d) => d.k[0]).join('') : 'no chart') + ')');
            check(g && !g.legend && g.allDayY === null && !g.more, 'no legend, no All day row, no "more"');
        }
        await context.close();
    }

    group = 'only reminders';
    {
        const { context, page } = await open(browser, base, { appts: [] });
        const c = await chart(page);
        check(!!c, 'the chart shows with only Classify reminders');
        if (c) {
            check(c.dots.length === 6 && c.dots.every((d) => d.k === 'reminder') && !c.more, 'the 6 future reminders, all green, no "more" (' + c.dots.length + ')');
            check(c.linePts.length === 0 && c.areaXs.length === 0, 'no line and no filled area');
            check(c.dots.every((d, i) => i === 0 || d.x >= c.dots[i - 1].x) && c.dots.every((d) => c.todayX < d.x), 'left to right from TODAY');
        }
        await context.close();
    }
    group = 'only all-day reminders';
    {
        const { context, page } = await open(browser, base, { appts: [], items: ITEMS.filter((x) => !x.time) });
        const c = await chart(page);
        check(c && c.dots.length === 3 && c.dots.every((d) => d.y === c.allDayY) && c.ticks.length >= 2, 'three dots on the All day row, hours still drawn (' + (c ? c.ticks.map((t) => t.v).join(' ') : 'no chart') + ')');
        await context.close();
    }
    group = 'neither';
    {
        const a = await open(browser, base, { appts: [], connected: false });
        check(!(await chart(a.page)), 'no appointments and not connected: no chart');
        await a.context.close();
        const b = await open(browser, base, { appts: [], items: ITEMS.filter((x) => x.date < '2026-12-14') });
        check(!!(await b.page.$('[data-cls="card"]')) && !(await chart(b.page)), 'connected but only past reminders: no chart');
        await b.context.close();
    }
    group = 'not connected';
    {
        const { context, page } = await open(browser, base, { connected: false });
        const c = await chart(page);
        check(c && c.dots.length === 3 && c.dots.every((d) => d.k === 'appointment') && !c.legend && c.allDayY === null, 'appointments only: yellow dots, no legend, no All day row');
        await tap(page, 2); await sleep(120);
        const d = await details(page);
        check(d && d.x + d.w <= 600 && d.x >= 0, 'the right-most details box stays inside the chart (T186): ' + (d ? d.x.toFixed(0) + '..' + (d.x + d.w).toFixed(0) : 'none'));
        await context.close();
    }

    group = 'layout';
    for (const dark of [false, true]) for (const width of [1440, 390, 375]) {
        const s = await open(browser, base, { width, dark });
        await tap(s.page, 7); await sleep(120);
        const m = await s.page.evaluate(() => {
            const svg = document.querySelector('svg[viewBox="0 0 600 280"]'), card = svg.closest('div').parentNode, cr = card.getBoundingClientRect();
            const lg = card.querySelector('[data-chart="legend"]').getBoundingClientRect();
            return { sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth, cardOk: cr.left >= 0 && cr.right <= document.documentElement.clientWidth + 0.5, legendOk: lg.left >= cr.left && lg.right <= cr.right + 0.5 };
        });
        const tag = (dark ? 'dark ' : 'light ') + width;
        check(m.sw <= m.vw, tag + ': nothing wider than the screen (' + m.sw + ' > ' + m.vw + ')');
        check(m.cardOk && m.legendOk, tag + ': chart card and legend inside the screen');
        const d = await details(s.page);
        check(d && d.x >= 0 && d.x + d.w <= 600, tag + ': the right-most details box inside the chart');
        await s.context.close();
    }
}

async function shots(browser, base) {
    fs.mkdirSync(SHOTS, { recursive: true });
    group = 'shots';
    for (const dark of [false, true]) for (const width of [1440, 390, 375]) {
        const { context, page } = await open(browser, base, { width, dark, fonts: true });
        const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }));
        check(m.sw <= m.vw, (dark ? 'dark ' : 'light ') + width + ': nothing wider than the screen');
        const card = page.locator('svg[viewBox="0 0 600 280"]').locator('xpath=../..');
        const base_ = 'chart-' + (dark ? 'dark' : 'light') + '-' + width;
        await card.screenshot({ path: path.join(SHOTS, base_ + '.png') }); console.log('  ' + base_ + '.png');
        if (width !== 375) {
            await tap(page, 2); await sleep(150); // the 2:15 PM Classify reminder
            await card.screenshot({ path: path.join(SHOTS, base_ + '-reminder-details.png') }); console.log('  ' + base_ + '-reminder-details.png');
        }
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
