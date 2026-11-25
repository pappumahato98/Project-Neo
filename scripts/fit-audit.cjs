/* Mobile fit audit — 390px phone viewport.
 * For each module: detect horizontal overflow (page wider than device),
 * list the offending elements, and screenshot for visual review.
 */
const { chromium } = require('/home/z/.npm-global/lib/node_modules/playwright');
const fs = require('fs');

const BASE = 'http://localhost:3000';
const MODULES = [
  'Dashboard', 'Front Desk', 'Room Management', 'Operations', 'Point of Sale',
  'Housekeeping', 'Guest CRM', 'HR & Payroll', 'Staff Management', 'Accounting',
  'Inventory', 'Maintenance', 'Revenue Mgmt', 'Channel Manager',
  'Help & Support', 'My Profile', 'Settings',
];

async function main() {
  fs.mkdirSync('/home/z/my-project/scripts/shots', { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true, isMobile: true, deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);

  if (await page.locator('input[type=email]').count()) {
    await page.fill('input[type=email]', 'admin@meridian.com');
    await page.fill('input[type=password]', 'password123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForTimeout(4000);
    try {
      await page.getByRole('button', { name: /Continue to Dashboard/i }).click({ timeout: 5000 });
      await page.waitForTimeout(4000);
    } catch {}
  }
  await page.waitForTimeout(2500);
  // dismiss welcome overlay if present
  try {
    const skip = page.getByRole('button', { name: /^skip/i }).first();
    if (await skip.isVisible({ timeout: 1200 })) { await skip.click(); await page.waitForTimeout(600); }
  } catch {}

  const results = [];
  for (const label of MODULES) {
    try {
      // open mobile sidebar sheet
      await page.getByRole('button', { name: /toggle sidebar/i }).click();
      await page.waitForTimeout(700);
      await page.getByRole('button', { name: new RegExp('^' + label, 'i') }).first().click({ timeout: 4000 });
      await page.waitForTimeout(4500);

      const audit = await page.evaluate(() => {
        const vw = window.innerWidth;
        const doc = document.documentElement;
        const hOverflow = doc.scrollWidth - doc.clientWidth;
        const offenders = [];
        for (const el of document.querySelectorAll('body *')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.right > vw + 8 || r.left < -8) {
            const cs = getComputedStyle(el);
            if (cs.position === 'fixed') continue; // toasts etc. are fine
            offenders.push({
              tag: el.tagName.toLowerCase(),
              cls: (typeof el.className === 'string' ? el.className : '').slice(0, 80),
              left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width),
              text: (el.textContent || '').trim().slice(0, 30),
            });
            if (offenders.length >= 40) break;
          }
        }
        return {
          vw,
          hOverflow,
          docW: doc.scrollWidth,
          // dedupe: keep only elements whose parent is not also an offender
          offenders,
        };
      });

      const file = `/home/z/my-project/scripts/shots/${label.replace(/[^a-z]+/gi, '-').toLowerCase()}.png`;
      await page.screenshot({ path: file });

      // trim offender list to outermost few (largest widths)
      const worst = audit.offenders
        .slice()
        .sort((a, b) => b.w - a.w)
        .slice(0, 4);
      results.push({ label, hOverflow: audit.hOverflow, offenders: audit.offenders.length, worst });
      console.log(`${audit.hOverflow > 0 ? 'OVERFLOW' : '   ok   '} ${label.padEnd(18)} hOverflow=${String(audit.hOverflow).padStart(4)}px offenders=${audit.offenders.length}`);
      if (audit.hOverflow > 0) worst.forEach(o => console.log(`          -> <${o.tag}> w=${o.w} right=${o.right} "${o.text}" cls=${o.cls.slice(0, 60)}`));
    } catch (e) {
      console.log(`  ERROR  ${label}: ${String(e).slice(0, 100)}`);
      results.push({ label, error: String(e).slice(0, 200) });
    }
  }

  fs.writeFileSync('/home/z/my-project/scripts/audit-results.json', JSON.stringify(results, null, 2));
  await browser.close();
  console.log('\nDone. Screenshots in scripts/shots/');
}
main().catch(e => { console.error(e); process.exit(1); });
