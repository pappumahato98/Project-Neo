/* Tablet + desktop verification of sticky dialog footer. */
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = 'http://localhost:3000';

async function run(width, height, label) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2000);
  if (await page.locator('input[type=email]').count()) {
    await page.fill('input[type=email]', 'admin@meridian.com');
    await page.fill('input[type=password]', 'password123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await sleep(3500);
    try { await page.getByRole('button', { name: /Continue to Dashboard/i }).click({ timeout: 4000 }); await sleep(3500); } catch {}
  }
  await sleep(1200);
  try {
    const skip = page.getByRole('button', { name: /^skip/i }).first();
    if (await skip.isVisible({ timeout: 1000 })) { await skip.click(); await sleep(300); }
  } catch {}

  // open walk-in dialog (sidebar sheet only on <lg; on desktop sidebar is already open)
  try { if (width < 768) await page.getByRole("button", { name: /toggle sidebar/i }).first().click({ timeout: 2000 }); await sleep(600); } catch (e) {}
  await page.getByRole('button', { name: /^Front Desk/i }).first().click(); await sleep(3000);
  await page.getByRole('tab', { name: /Arrivals/i }).first().click({ timeout: 5000 }).catch(async () => {
    await page.getByText('Arrivals', { exact: true }).first().click();
  });
  await sleep(1200);
  await page.locator('button').filter({ has: page.locator('svg.lucide-footprints') }).first().click();
  await sleep(1400);

  const m = await page.evaluate(() => {
    const dlg = document.querySelector('[role=dialog]');
    if (!dlg) return { found: false };
    dlg.scrollTop = 0;
    const footer = dlg.querySelector('[data-slot="dialog-footer"]');
    if (!footer) return { found: true, footer: false };
    const fr = footer.getBoundingClientRect();
    const primary = [...footer.querySelectorAll('button')].pop();
    return {
      found: true, position: getComputedStyle(footer).position,
      dialogRect: { w: Math.round(dlg.getBoundingClientRect().width), h: Math.round(dlg.getBoundingClientRect().height) },
      scrolls: dlg.scrollHeight > dlg.clientHeight,
      footerBottom: Math.round(fr.bottom), vh: window.innerHeight,
      pinned: fr.bottom <= Math.min(window.innerHeight, dlg.getBoundingClientRect().bottom) + 1 && primary && primary.getBoundingClientRect().bottom <= window.innerHeight,
      primary: primary ? primary.textContent.trim().slice(0, 25) : null,
      primaryVisible: primary ? primary.getBoundingClientRect().bottom <= window.innerHeight : false,
    };
  });
  console.log(label, JSON.stringify(m));
  await browser.close();
}

(async () => {
  await run(768, 1024, 'tablet-768 :');
  await run(1280, 800, 'desktop-1280:');
})();
