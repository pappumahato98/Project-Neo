/* Re-screenshot fixed pages + POS payment sheet at 390px. */
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = 'http://localhost:3000';
const SHOTS = '/home/z/my-project/scripts/shots/after';

async function main() {
  require('fs').mkdirSync(SHOTS, { recursive: true });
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
  await sleep(1500);
  try {
    const skip = page.getByRole('button', { name: /^skip/i }).first();
    if (await skip.isVisible({ timeout: 1200 })) { await skip.click(); await sleep(400); }
  } catch {}

  const goto = async (label, wait = 4000) => {
    await page.getByRole('button', { name: /toggle sidebar/i }).click(); await sleep(700);
    await page.getByRole('button', { name: new RegExp('^' + label, 'i') }).first().click();
    await sleep(wait);
  };

  // Front Desk (stat cards + breadcrumb)
  await goto('Front Desk');
  await page.screenshot({ path: `${SHOTS}/front-desk.png` });

  // Room Management (toolbar + drawer)
  await goto('Room Management', 4500);
  await page.screenshot({ path: `${SHOTS}/room-management.png` });
  await page.getByText(/^\d{3}$/, { exact: true }).first().click(); await sleep(1800);
  await page.screenshot({ path: `${SHOTS}/room-drawer.png` });
  await page.keyboard.press('Escape'); await sleep(500);

  // Inventory empty state
  await goto('Inventory', 4000);
  await page.screenshot({ path: `${SHOTS}/inventory.png` });

  // Channel Manager header
  await goto('Channel Manager', 4000);
  await page.screenshot({ path: `${SHOTS}/channel-manager.png` });

  // POS payment sheet
  await goto('Point of Sale', 5000);
  const card = page.locator('button, [role=button]').filter({ hasText: /Rs\.?\s?[\d,]+/ }).first();
  await card.click({ timeout: 8000 }); await sleep(2500);
  await page.getByText('Confirm Payment', { exact: false }).first().click(); await sleep(2000);
  await page.screenshot({ path: `${SHOTS}/pos-payment.png` });

  await browser.close();
  console.log('saved to', SHOTS);
}
main().catch(e => { console.error(e); process.exit(1); });
