/* Single-finger touch scroll reproducer/verifier.
 * Uses REAL CDP touch events (Input.dispatchTouchEvent) — the same input
 * pipeline a physical finger uses — not synthetic TouchEvents, which never
 * drive native scrolling.
 */
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');

const BASE = 'http://localhost:3000';
const EMAIL = 'admin@meridian.com';
const PASSWORD = 'password123';

async function touchSwipe(cdp, page, x, y, dx, dy, steps = 14) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
  });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }],
    });
    await page.waitForTimeout(16); // ~60fps gesture cadence
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(350); // let momentum settle
}

async function probe(page, x, y) {
  return page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py);
    if (!el) return { hit: 'none', chain: [], prevented: null };
    const chain = [];
    let n = el;
    for (let i = 0; n && i < 6; i++) {
      const cs = getComputedStyle(n);
      chain.push({
        tag: n.tagName.toLowerCase(),
        cls: (typeof n.className === 'string' ? n.className : '').slice(0, 60),
        touchAction: cs.touchAction,
        overflowY: cs.overflowY,
        overscroll: cs.overscrollBehavior,
      });
      n = n.parentElement;
    }
    // synthetic touch to see if any non-passive listener preventDefaults
    let prevented = null;
    try {
      const t = new Touch({ identifier: 1, target: el, clientX: px, clientY: py });
      const ev = new TouchEvent('touchmove', {
        touches: [t], targetTouches: [t], changedTouches: [t],
        bubbles: true, cancelable: true,
      });
      el.dispatchEvent(ev);
      prevented = ev.defaultPrevented;
    } catch (e) { prevented = 'err:' + e.message; }
    return {
      hit: el.tagName.toLowerCase() + '.' + (typeof el.className === 'string' ? el.className.split(' ')[0] : ''),
      chain, prevented,
      doc: { scrollY: window.scrollY, scrollable: document.documentElement.scrollHeight > window.innerHeight },
    };
  }, [x, y]);
}

async function scrollAmount(page) {
  return page.evaluate(() => ({
    doc: window.scrollY,
    inner: document.querySelector('.app-shell-scroll') ? document.querySelector('.app-shell-scroll').scrollTop : -1,
  }));
}

async function runCase(browser, label, { width, height, module }) {
  const context = await browser.newContext({
    viewport: { width, height },
    hasTouch: true,
    isMobile: width < 1024,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);

  // login if needed
  if (await page.locator('input[type=email]').count()) {
    await page.fill('input[type=email]', EMAIL);
    await page.fill('input[type=password]', PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForTimeout(4000);
    // property selector
    try {
      await page.getByRole('button', { name: /Continue to Dashboard/i }).click({ timeout: 5000 });
      await page.waitForTimeout(4000);
    } catch {}
  }
  await page.waitForTimeout(2500);

  // open sidebar, navigate to module
  if (module !== 'dashboard') {
    await page.getByRole('button', { name: /toggle sidebar/i }).click();
    await page.waitForTimeout(800);
    const target = { 'front-desk': 'Front Desk', pos: 'Point of Sale' }[module];
    try {
      await page.getByRole('button', { name: new RegExp('^' + target, 'i') }).first().click({ timeout: 4000 });
    } catch (e) { console.log(label, 'nav-fallback'); await page.getByText(target, { exact: false }).first().click(); }
    await page.waitForTimeout(5000);
  }

  // dismiss welcome overlay if present
  try {
    const skip = page.getByRole('button', { name: /skip|continue/i }).first();
    if (await skip.isVisible({ timeout: 1500 })) { await skip.click(); await page.waitForTimeout(800); }
  } catch {}

  const before = await scrollAmount(page);
  const cx = Math.floor(width / 2);
  const cy = Math.floor(height * 0.65);
  const info = await probe(page, cx, cy);

  // real single-finger swipe UP (content should move up = scroll down)
  await touchSwipe(cdp, page, cx, cy, 0, -Math.floor(height * 0.4));
  const after = await scrollAmount(page);

  const docDelta = after.doc - before.doc;
  const innerDelta = after.inner - before.inner;
  const ok = docDelta > 20 || innerDelta > 20;

  // WebKit regression assertion: below lg, scroll containers (the
  // overflow-auto panels) must compute overscroll-behavior: auto/visible —
  // contain on a non-overflowing scroller eats one-finger drags on iOS.
  const overscrollAudit = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.overflow-y-auto, .overflow-auto, .app-shell-scroll')) {
      const cs = getComputedStyle(el);
      if (cs.overscrollBehavior.includes('contain')) {
        out.push({
          cls: (typeof el.className === 'string' ? el.className : '').slice(0, 70),
          overflowing: el.scrollHeight > el.clientHeight + 2,
          overscroll: cs.overscrollBehavior,
        });
      }
    }
    return out;
  });
  const chainedBlocked = overscrollAudit.filter(o => !o.overflowing).length;
  console.log(`\n=== ${label} (${width}x${height}) ===`);
  console.log(`  hit-element : ${info.hit}`);
  console.log(`  touchAction : ${info.chain[0]?.touchAction} | overflowY(hit): ${info.chain[0]?.overflowY}`);
  console.log(`  chain       : ${info.chain.map(c => c.tag + (c.touchAction !== 'auto' ? '[' + c.touchAction + ']' : '')).join(' > ')}`);
  console.log(`  preventDefault on touchmove: ${info.prevented}`);
  console.log(`  contain on NON-overflowing scrollers: ${chainedBlocked} ${chainedBlocked ? JSON.stringify(overscrollAudit.filter(o => !o.overflowing)) : '(none — chaining free)'}`);
  console.log(`  doc scroll  : ${before.doc} -> ${after.doc} (delta ${docDelta})`);
  console.log(`  inner scroll: ${before.inner} -> ${after.inner} (delta ${innerDelta})`);
  console.log(`  RESULT      : ${ok && chainedBlocked === 0 ? 'TOUCH SCROLLS OK' : (ok ? 'SCROLLS but contain still blocks chaining on ' + chainedBlocked + ' non-overflowing panes' : '!!! SINGLE-FINGER TOUCH SCROLL BLOCKED !!!')}`);

  await context.close();
  return ok;
}

(async () => {
  const browser = await chromium.launch();
  const results = [];
  results.push(['dashboard@390', await runCase(browser, 'dashboard-mobile', { width: 390, height: 844, module: 'dashboard' })]);
  results.push(['front-desk@390', await runCase(browser, 'front-desk-mobile', { width: 390, height: 844, module: 'front-desk' })]);
  results.push(['pos@390', await runCase(browser, 'pos-mobile', { width: 390, height: 844, module: 'pos' })]);
  results.push(['dashboard@768 (tablet)', await runCase(browser, 'dashboard-tablet', { width: 768, height: 1024, module: 'dashboard' })]);
  results.push(['dashboard@1280 (locked frame)', await runCase(browser, 'desktop-locked', { width: 1280, height: 800, module: 'dashboard' })]);
  await browser.close();
  console.log('\n========== SUMMARY ==========');
  for (const [name, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
})();
