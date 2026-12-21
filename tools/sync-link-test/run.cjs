/**
 * The private sync link in "Auto-sync to Google Calendar / Outlook" is hidden by default (T187).
 * Hidden: the field shows https://calendar.exilir.net/feed/••••••••••••.ics and the token is nowhere in the page.
 * Show / Hide toggles it; Copy link copies the full link in both states; a reload and Reset link end hidden.
 * Firebase is replaced by ../reminders-test/fake-firebase-compat.js with a made-up token; the clipboard is stubbed.
 *   NODE_PATH=C:/dev/harness-tools/node_modules node tools/sync-link-test/run.cjs [dirWithIndexHtml]
 *   NODE_PATH=... node tools/sync-link-test/run.cjs --shots [outDir] [dirWithIndexHtml]   (hidden state only)
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '../..');
const argv = process.argv.slice(2);
const SHOTS = argv[0] === '--shots' ? path.resolve(argv[1] || path.join(ROOT, 'docs/screenshots/t187')) : null;
const DIR = path.resolve((SHOTS ? argv[2] : argv[0]) || ROOT);
const FAKE = fs.readFileSync(path.join(ROOT, 'tools/reminders-test/fake-firebase-compat.js'), 'utf8');
const UID = 'test-uid-1';
const TK = 'beefcafe'.repeat(5); // made up, 40 hex
const FULL = 'https://calendar.exilir.net/feed/' + TK + '.ics';
const MASKED = 'https://calendar.exilir.net/feed/' + '\u2022'.repeat(12) + '.ics';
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
    const cfg = { user: { uid: UID }, docs: { ['calendars/' + UID]: { feedToken: TK, appointments: '[]' } }, persist: true, authDelay: 200 };
    await context.addInitScript(([c, dark, answer]) => {
        window.__FAKE = c;
        if (dark) try { localStorage.setItem('exilirCalendarDark', 'true'); } catch (e) {}
        window.__copied = []; window.__confirms = 0;
        try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (s) => { window.__copied.push(s); return Promise.resolve(); } } }); } catch (e) {}
        window.confirm = () => { window.__confirms++; return answer; };
    }, [cfg, !!o.dark, o.confirm !== false]);
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto(base + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => document.body.innerText.includes('Auto-sync to Google Calendar'), null, { timeout: 15000 }).catch(() => {});
    await sleep(500);
    return { context, page };
}

// The sync box and what it shows
const box = (page, tk) => page.evaluate((t) => {
    const title = [...document.querySelectorAll('span')].find((s) => s.textContent === 'Auto-sync to Google Calendar / Outlook');
    if (!title) return null;
    const card = title.closest('div[style*="border-radius: 16px"]');
    const input = card.querySelector('input');
    const btn = (re) => [...card.querySelectorAll('button')].find((b) => re.test(b.innerText.trim()));
    const toggle = btn(/^(Show|Hide)$/);
    return {
        value: input.value, toggle: toggle ? toggle.innerText.trim() : null, pressed: toggle ? toggle.getAttribute('aria-pressed') : null,
        copyText: (btn(/^(Copy link|Copied!)$/) || {}).innerText,
        tokenInText: document.body.innerText.includes(t), tokenInHtml: document.documentElement.outerHTML.includes(t),
        tokenInValues: [...document.querySelectorAll('input,textarea')].some((e) => (e.value || '').includes(t)),
        copied: window.__copied.slice(), confirms: window.__confirms,
    };
}, tk || TK);
const click = (page, re) => page.evaluate((src) => { const r = new RegExp(src); const title = [...document.querySelectorAll('span')].find((s) => s.textContent === 'Auto-sync to Google Calendar / Outlook'); const b = [...title.closest('div[style*="border-radius: 16px"]').querySelectorAll('button')].find((x) => r.test(x.innerText.trim())); if (b) b.click(); return !!b; }, re.source);

async function run(browser, base) {
    group = 'sync link';
    const { context, page } = await open(browser, base);
    let b = await box(page);
    check(!!b, 'the sync box is shown');
    if (!b) { await context.close(); return; }
    check(b.value === MASKED, 'hidden by default: ' + b.value);
    check(!b.tokenInText && !b.tokenInHtml && !b.tokenInValues, 'hidden: the token is not in the page text, the HTML or any field value');
    check(b.toggle === 'Show' && b.pressed === 'false', 'a Show button (aria-pressed false)');
    await click(page, /^Copy link$/); await sleep(200);
    b = await box(page);
    check(b.copied[b.copied.length - 1] === FULL, 'Copy link while hidden copies the full link');
    check(b.copyText === 'Copied!', 'Copy link shows "Copied!"');
    await sleep(2700);
    await click(page, /^Show$/); await sleep(200);
    b = await box(page);
    check(b.value === FULL && b.toggle === 'Hide' && b.pressed === 'true', 'Show reveals the full link and becomes Hide');
    await click(page, /^Copy link$/); await sleep(200);
    b = await box(page);
    check(b.copied[b.copied.length - 1] === FULL && b.copyText === 'Copied!', 'Copy link while shown copies the full link');
    await click(page, /^Hide$/); await sleep(200);
    b = await box(page);
    check(b.value === MASKED && b.toggle === 'Show' && !b.tokenInHtml && !b.tokenInValues, 'Hide masks it again');
    await click(page, /^Show$/); await sleep(200);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.body.innerText.includes('Auto-sync to Google Calendar'), null, { timeout: 15000 }).catch(() => {});
    await sleep(500);
    b = await box(page);
    check(b.value === MASKED && b.toggle === 'Show' && !b.tokenInHtml, 'a reload starts hidden (it was shown before)');

    // Reset link: confirm kept, ends hidden with a new token
    await click(page, /^Show$/); await sleep(200);
    await click(page, /^Reset link$/); await sleep(800);
    b = await box(page);
    const newTk = await page.evaluate(() => JSON.parse(localStorage.getItem('__fakeDocs'))['calendars/test-uid-1'].feedToken);
    check(b.confirms === 1, 'Reset link asks to confirm (' + b.confirms + ')');
    check(newTk && newTk !== TK && /^[0-9a-f]{40}$/.test(newTk), 'Reset link makes a new link');
    check(b.value === MASKED && b.toggle === 'Show', 'after Reset the box is hidden again');
    const after = await box(page, newTk);
    check(!after.tokenInHtml && !after.tokenInValues && !after.tokenInText, 'the new token is not in the page while hidden');
    await click(page, /^Copy link$/); await sleep(200);
    b = await box(page, newTk);
    check(b.copied[b.copied.length - 1] === 'https://calendar.exilir.net/feed/' + newTk + '.ics', 'Copy link copies the new full link');
    await context.close();

    const no = await open(browser, base, { confirm: false });
    await click(no.page, /^Reset link$/); await sleep(500);
    const nb = await box(no.page);
    const kept = await no.page.evaluate(() => JSON.parse(localStorage.getItem('__fakeDocs'))['calendars/test-uid-1'].feedToken);
    check(nb.confirms === 1 && kept === TK && nb.value === MASKED, 'Reset link cancelled: nothing changes');
    await no.context.close();

    group = 'layout';
    for (const dark of [false, true]) for (const width of [390, 375, 1280]) {
        const s = await open(browser, base, { width, dark });
        await click(s.page, /^Show$/); await sleep(150); await click(s.page, /^Hide$/); await sleep(150);
        const m = await s.page.evaluate(() => {
            const vw = document.documentElement.clientWidth;
            const title = [...document.querySelectorAll('span')].find((x) => x.textContent === 'Auto-sync to Google Calendar / Outlook');
            const card = title.closest('div[style*="border-radius: 16px"]'), cr = card.getBoundingClientRect();
            const parts = [card.querySelector('input'), ...card.querySelectorAll('button')].map((e) => { const r = e.getBoundingClientRect(); return { name: e.innerText || 'field', ok: r.left >= cr.left - 0.5 && r.right <= cr.right + 0.5 && r.right <= vw + 0.5 && r.width > 0 && (e.tagName === 'INPUT' || e.scrollWidth <= e.clientWidth + 1) }; }); // a long link scrolls inside its field, as before
            return { sw: document.documentElement.scrollWidth, vw, bad: parts.filter((p) => !p.ok).map((p) => p.name) };
        });
        const tag = (dark ? 'dark ' : 'light ') + width;
        check(m.sw <= m.vw, tag + ': nothing wider than the screen (' + m.sw + ' > ' + m.vw + ')');
        check(m.bad.length === 0, tag + ': field and buttons inside the box and not cut off: ' + m.bad.join(', '));
        await s.context.close();
    }
}

async function shots(browser, base) {
    fs.mkdirSync(SHOTS, { recursive: true });
    group = 'shots';
    for (const dark of [false, true]) for (const width of [1440, 390, 375]) {
        const { context, page } = await open(browser, base, { width, dark, fonts: true });
        const b = await box(page);
        check(b && b.value === MASKED && !b.tokenInHtml, (dark ? 'dark ' : 'light ') + width + ': hidden before the picture');
        const card = page.locator('span', { hasText: 'Auto-sync to Google Calendar / Outlook' }).locator('xpath=ancestor::div[contains(@style,"border-radius: 16px")][1]');
        const name = 'sync-link-hidden-' + (dark ? 'dark' : 'light') + '-' + width + '.png';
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
