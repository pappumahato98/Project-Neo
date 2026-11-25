/* Retry failed dialog flows with fixed selectors. */
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const fs = require('fs');
const BASE = 'http://localhost:3000';
const SHOTS = '/home/z/my-project/scripts/shots/dialogs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function measureDialog(page, name) {
  return page.evaluate((label) => {
    const dlg = document.querySelector('[role=dialog]');
    if (!dlg) return { label, found: false };
    const vw = window.innerWidth, vh = window.innerHeight;
    const r = dlg.getBoundingClientRect();
    const cs = getComputedStyle(dlg);
    let innerScrollers = 0;
    for (const el of dlg.querySelectorAll('*')) {
      const s = getComputedStyle(el);
      if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4) innerScrollers++;
    }
    const clippedContent = dlg.scrollHeight > dlg.clientHeight + 8 && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll';
    const buttons = [...dlg.querySelectorAll('button')].filter(b => b.getBoundingClientRect().height > 0);
    const lastBtn = buttons[buttons.length - 1];
    return {
      label, found: true,
      rect: { top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      fitsViewport: r.left >= -1 && r.right <= vw + 1 && r.top >= -1 && r.bottom <= vh + 1,
      scrollH: dlg.scrollHeight, clientH: dlg.clientHeight,
      clippedContent, innerScrollers,
      lastBtn: lastBtn ? { text: (lastBtn.textContent || '').trim().slice(0, 24), bottom: Math.round(lastBtn.getBoundingClientRect().bottom), within: lastBtn.getBoundingClientRect().bottom <= vh } : null,
      vh,
    };
  }, name);
}

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true, isMobile: true, deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  if (await page.locator('input[type=email]').count()) {
    await page.fill('input[type=email]', 'admin@meridian.com');
    await page.fill('input[type=password]', 'password123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await sleep(4000);
    try { await page.getByRole('button', { name: /Continue to Dashboard/i }).click({ timeout: 5000 }); await sleep(4000); } catch {}
  }
  await sleep(2000);
  try {
    const skip = page.getByRole('button', { name: /^skip/i }).first();
    if (await skip.isVisible({ timeout: 1200 })) { await skip.click(); await sleep(500); }
  } catch {}

  // 1. Settings dialog — the round avatar button (rounded-full) in header
  try {
    await page.locator('header button.rounded-full').first().click();
    await sleep(800);
    await page.getByText('Settings', { exact: true }).first().click();
    await sleep(1500);
    const m = await measureDialog(page, 'settings-dialog');
    await page.screenshot({ path: `${SHOTS}/settings-dialog.png` });
    console.log('settings:', JSON.stringify(m, null, 1).slice(0, 500));
    await page.keyboard.press('Escape'); await sleep(600);
    // also screenshot the general tab scrolled to bottom if content long
  } catch (e) { console.log('settings ERROR', String(e).slice(0, 150)); }

  // 2. Notifications dropdown (popover)
  try {
    await page.getByRole('button', { name: /notifications/i }).first().click();
    await sleep(1000);
    const m = await page.evaluate(() => {
      const pop = document.querySelector('[data-radix-popper-content-wrapper]') || document.querySelector('[role=menu]');
      if (!pop) return { found: false };
      const r = pop.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      return { found: true, rect: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) }, fits: r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= vh, scrollH: pop.scrollHeight, clientH: pop.clientHeight };
    });
    await page.screenshot({ path: `${SHOTS}/notifications-dropdown.png` });
    console.log('notifications:', JSON.stringify(m));
    await page.keyboard.press('Escape'); await sleep(500);
  } catch (e) { console.log('notifications ERROR', String(e).slice(0, 150)); }

  // 3. Front Desk → Arrivals → Walk-in
  try {
    await page.getByRole('button', { name: /toggle sidebar/i }).click(); await sleep(700);
    await page.getByRole('button', { name: /^Front Desk/i }).first().click(); await sleep(4000);
    // click the Arrivals tab inside the module
    await page.getByRole('tab', { name: /Arrivals/i }).first().click({ timeout: 6000 }).catch(async () => {
      await page.getByText('Arrivals', { exact: true }).first().click();
    });
    await sleep(2000);
    await page.screenshot({ path: `${SHOTS}/frontdesk-arrivals.png` });
    // walk-in button (footprints icon, text hidden on mobile)
    const walkBtn = page.locator('button').filter({ has: page.locator('svg.lucide-footprints') }).first();
    await walkBtn.click({ timeout: 6000 });
    await sleep(1800);
    const m = await measureDialog(page, 'frontdesk-walkin');
    await page.screenshot({ path: `${SHOTS}/frontdesk-walkin.png` });
    console.log('walkin:', JSON.stringify(m, null, 1).slice(0, 500));
  } catch (e) { console.log('walkin ERROR', String(e).slice(0, 200)); }

  await browser.close();
}
main().catch(e => { console.error(e); process.exit(1); });
