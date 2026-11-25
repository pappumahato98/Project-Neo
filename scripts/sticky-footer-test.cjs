/* Verify sticky DialogFooter on mobile: open walk-in + guest profile
 * dialogs, scroll their content to the TOP, and confirm the primary
 * action button is still visible (pinned by the sticky footer). */
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = 'http://localhost:3000';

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
  await sleep(1500);
  try {
    const skip = page.getByRole('button', { name: /^skip/i }).first();
    if (await skip.isVisible({ timeout: 1200 })) { await skip.click(); await sleep(400); }
  } catch {}

  const check = async (name) => page.evaluate((label) => {
    const dlg = document.querySelector('[role=dialog]');
    if (!dlg) return { label, found: false };
    dlg.scrollTop = 0; // scroll form to TOP — footer must stay pinned
    const footer = dlg.querySelector('[data-slot="dialog-footer"]');
    if (!footer) return { label, found: true, footer: false };
    const cs = getComputedStyle(footer);
    const fr = footer.getBoundingClientRect();
    const vh = window.innerHeight;
    const primary = [...footer.querySelectorAll('button')].pop();
    const pr = primary ? primary.getBoundingClientRect() : null;
    return {
      label, found: true, footer: true,
      position: cs.position,
      footerVisibleAtTopScroll: fr.bottom <= vh && fr.bottom > vh - 200,
      footerBottom: Math.round(fr.bottom), vh,
      primaryText: primary ? primary.textContent.trim().slice(0, 30) : null,
      primaryVisible: pr ? (pr.bottom <= vh && pr.top >= 0) : false,
      scrolledUnder: dlg.scrollHeight > dlg.clientHeight,
    };
  }, name);

  // walk-in dialog
  await page.getByRole('button', { name: /toggle sidebar/i }).click(); await sleep(700);
  await page.getByRole('button', { name: /^Front Desk/i }).first().click(); await sleep(3500);
  await page.getByRole('tab', { name: /Arrivals/i }).first().click({ timeout: 6000 }).catch(async () => {
    await page.getByText('Arrivals', { exact: true }).first().click();
  });
  await sleep(1500);
  await page.locator('button').filter({ has: page.locator('svg.lucide-footprints') }).first().click();
  await sleep(1500);
  console.log('walkin :', JSON.stringify(await check('walkin')));
  await page.screenshot({ path: '/home/z/my-project/scripts/shots/dialogs/walkin-sticky.png' });
  await page.keyboard.press('Escape'); await sleep(500);

  // guest profile form
  await page.getByRole('button', { name: /toggle sidebar/i }).click(); await sleep(700);
  await page.getByRole('button', { name: /^Guest CRM/i }).first().click(); await sleep(3500);
  await page.getByRole('button', { name: /New Profile/i }).first().click();
  await sleep(1500);
  console.log('guest  :', JSON.stringify(await check('guest-profile')));
  await page.screenshot({ path: '/home/z/my-project/scripts/shots/dialogs/guest-sticky.png' });
  await page.keyboard.press('Escape'); await sleep(400);

  await browser.close();
}
main().catch(e => { console.error(e); process.exit(1); });
