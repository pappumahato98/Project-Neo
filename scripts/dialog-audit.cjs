/* Dialog/popup mobile fit audit — 390px.
 * Opens each key dialog/sheet/dropdown, measures geometry:
 *  - does the dialog rect fit the viewport?
 *  - does inner content overflow WITHOUT being scrollable (clipped)?
 *  - are the last action buttons visible?
 * Screenshots each for visual review.
 */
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
    // any scrollable region inside?
    let innerScrollers = 0, clippedContent = false;
    for (const el of dlg.querySelectorAll('*')) {
      const s = getComputedStyle(el);
      const scrollable = (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4;
      if (scrollable) innerScrollers++;
    }
    // content taller than dialog and dialog itself not scrollable => clipped
    if (dlg.scrollHeight > dlg.clientHeight + 8 && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll') clippedContent = true;
    // deepest visible text bottom vs dialog bottom — is stuff cut?
    const buttons = [...dlg.querySelectorAll('button')].filter(b => {
      const br = b.getBoundingClientRect();
      return br.height > 0 && br.bottom <= r.bottom + 2;
    });
    const lastBtn = buttons[buttons.length - 1];
    const btnInfo = lastBtn ? {
      text: (lastBtn.textContent || '').trim().slice(0, 24),
      bottom: Math.round(lastBtn.getBoundingClientRect().bottom),
      withinViewport: lastBtn.getBoundingClientRect().bottom <= vh,
    } : null;
    return {
      label, found: true,
      rect: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
      fitsViewport: r.left >= -1 && r.right <= vw + 1 && r.top >= -1 && r.bottom <= vh + 1,
      dialogScrollH: dlg.scrollHeight, dialogClientH: dlg.clientHeight,
      clippedContent, innerScrollers, btnInfo, vw, vh,
    };
  }, name);
}

async function gotoModule(page, label) {
  await page.getByRole('button', { name: /toggle sidebar/i }).click();
  await sleep(700);
  await page.getByRole('button', { name: new RegExp('^' + label, 'i') }).first().click({ timeout: 4000 });
  await sleep(4000);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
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
    try {
      await page.getByRole('button', { name: /Continue to Dashboard/i }).click({ timeout: 5000 });
      await sleep(4000);
    } catch {}
  }
  await sleep(2000);
  try {
    const skip = page.getByRole('button', { name: /^skip/i }).first();
    if (await skip.isVisible({ timeout: 1200 })) { await skip.click(); await sleep(500); }
  } catch {}

  const results = [];
  const test = async (name, fn) => {
    try {
      await fn();
      const m = await measureDialog(page, name);
      await page.screenshot({ path: `${SHOTS}/${name}.png` });
      results.push(m);
      if (!m.found) console.log(`??      ${name}: no [role=dialog] appeared`);
      else console.log(
        `${m.fitsViewport && !m.clippedContent ? 'OK     ' : 'BROKEN '} ${name}`,
        `rect=${m.rect.w}x${m.rect.h} fits=${m.fitsViewport} clip=${m.clippedContent} scrollers=${m.innerScrollers}`,
        m.btnInfo ? `lastBtn="${m.btnInfo.text}" btm=${m.btnInfo.bottom}/${m.vh} inVp=${m.btnInfo.withinViewport}` : ''
      );
    } catch (e) {
      console.log(`ERROR   ${name}: ${String(e).slice(0, 120)}`);
      results.push({ label: name, error: String(e).slice(0, 200) });
    }
    // close any open dialog
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(500);
  };

  // 1. Settings dialog from avatar dropdown
  await test('settings-dialog', async () => {
    await page.locator('header button').filter({ has: page.locator('img, .size-6, .size-7, .size-8') }).last().click();
    await sleep(800);
    await page.getByText('Settings', { exact: true }).first().click();
    await sleep(1200);
  });

  // 2. Notification bell dropdown
  await test('notifications-dropdown', async () => {
    await page.getByRole('button', { name: /notifications/i }).first().click();
    await sleep(1000);
  });

  // 3. CRM guest profile form
  await test('crm-new-profile', async () => {
    await gotoModule(page, 'Guest CRM');
    await page.getByRole('button', { name: /New Profile/i }).first().click();
    await sleep(1500);
  });

  // 4. Front Desk walk-in check-in
  await test('frontdesk-walkin', async () => {
    await gotoModule(page, 'Front Desk');
    await sleep(1500);
    // Arrivals sub-view has the walk-in button (footprints icon)
    await page.getByRole('button', { name: /walk.?in/i }).first().click();
    await sleep(1500);
  });

  // 5. POS payment sheet (load a running order, then Confirm Payment)
  await test('pos-payment-sheet', async () => {
    await gotoModule(page, 'Point of Sale');
    await sleep(3500);
    // click first running-order card (John Smith etc.)
    const card = page.locator('button, [role=button]').filter({ hasText: /Rs\.?\s?[\d,]+/ }).first();
    await card.click({ timeout: 6000 });
    await sleep(2500);
    // mobile sticky bar: "Confirm Payment"
    await page.getByText('Confirm Payment', { exact: false }).first().click();
    await sleep(2000);
  });

  // 6. Room detail drawer (Sheet)
  await test('room-detail-drawer', async () => {
    await gotoModule(page, 'Room Management');
    await sleep(2000);
    // click the first room card (they show room numbers like 101)
    await page.getByText(/^\d{3}$/, { exact: true }).first().click();
    await sleep(2000);
  });

  fs.writeFileSync('/home/z/my-project/scripts/dialog-audit.json', JSON.stringify(results, null, 2));
  await browser.close();
  console.log('\nScreenshots in', SHOTS);
}
main().catch(e => { console.error(e); process.exit(1); });
