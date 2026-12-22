/*
 * npm run screenshots: make the store images in docs/store-images/ (1280x800) and docs/panel.png.
 * Runs the real extension on job-board.html. Every request is answered locally, so no real job is ever shown.
 */
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'store-images');
const DAY = 24 * 60 * 60 * 1000;
const url = (n) => `https://www.linkedin.com/jobs/search-results/?currentJobId=${9200000000 + n}`;

/** Made-up applications for the tracker. */
function applications(now) {
  return [
    ['Data Analyst', 'Harborview Logistics', 1, 'applied', 0, 'low', 9200000003],
    ['Software Developer I', 'Cedar Point Credit Union', 2, 'applied', 5, 'low'],
    ['Junior Test Engineer', 'Maple Grove Tech', 9, 'applied', 18, 'low'],
    ['QA Analyst', 'Bluebird Insurance', 12, 'interviewing', 3, 'low'],
    ['Web Developer', 'Lakeshore Media', 16, 'rejected', 30, 'medium'],
    ['Support Engineer', 'Stonebridge Data', 24, 'applied', 55, 'medium'],
  ].map(([title, company, days, status, score, level, id], i) => {
    const at = now - days * DAY - 60_000;
    const key = `linkedin:${id || 9300000001 + i}`;
    return { key, site: 'linkedin', id: key.slice(9), title, company, url: '', firstSeen: at, lastSeen: at, views: 1, status, appliedAt: at, score, level };
  });
}

async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gjd-shots-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`, '--disable-features=DisableLoadExtensionCommandLineSwitch'],
  });
  try {
    const board = fs.readFileSync(path.join(__dirname, 'job-board.html'), 'utf8');
    await context.route(/^https?:/, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: board }));
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
    const own = (file) => new URL(`/popup/${file}`, worker.url()).href;
    const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) });

    const page = await context.newPage();
    const panel = page.locator('#ghost-job-detector');
    await page.goto(url(1));
    await panel.getByText('High ghost risk').waitFor();
    await page.locator('.gjd-badge', { hasText: 'ghost risk' }).waitFor();
    await shot(page, 'screenshot-1-high-risk.png');
    fs.copyFileSync(path.join(OUT, 'screenshot-1-high-risk.png'), path.join(ROOT, 'docs', 'panel.png'));

    await page.goto(url(2));
    await panel.getByText('Low ghost risk').waitFor();
    await page.locator('.gjd-badge').nth(4).waitFor();
    await shot(page, 'screenshot-2-low-risk.png');

    const popup = await context.newPage();
    await popup.goto(own('popup.html'));
    const jobs = applications(Date.now());
    await popup.evaluate((items) => chrome.storage.local.set(items), Object.fromEntries(jobs.map((j) => [`job:${j.key}`, j])));

    await page.bringToFront();
    await page.getByText('✓ Applied').waitFor();
    await panel.getByRole('button', { name: 'details' }).click();
    await panel.getByRole('button', { name: 'I applied' }).waitFor({ state: 'hidden' });
    await shot(page, 'screenshot-3-search-badges.png');

    await popup.setViewportSize({ width: 440, height: 600 });
    await popup.reload();
    const tabs = [];
    for (const tab of ['Applications', 'Follow up']) {
      await popup.getByRole('button', { name: tab }).click();
      await popup.locator('.row').first().waitFor();
      tabs.push((await popup.locator('body').screenshot()).toString('base64'));
    }
    const frame = await context.newPage();
    await frame.setContent(`<style>body{margin:0;height:800px;background:#27333f;color:#fff;text-align:center;font-family:"Segoe UI",sans-serif}
      h1{font-size:38px;margin:0;padding:46px 0 30px}img{border-radius:12px;margin:0 20px;vertical-align:top}</style>
      <h1>Track applications and know when to follow up</h1>${tabs.map((b) => `<img src="data:image/png;base64,${b}">`).join('')}`);
    await shot(frame, 'screenshot-4-tracker.png');

    const settings = await context.newPage();
    await settings.goto(own('settings.html'));
    await settings.getByRole('checkbox').check();
    await shot(settings, 'screenshot-5-settings.png');
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
