/*
 * End-to-end tests: the real extension in a real Chromium, on made-up job pages.
 * Requests to LinkedIn and Indeed are answered locally, so the tests don't depend on the live sites.
 */
const { test: base, expect, chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const page_ = (name) => fs.readFileSync(path.join(ROOT, 'test', name), 'utf8');
const SEARCH = 'https://www.linkedin.com/jobs/search-results/?currentJobId=9000000001';

const test = base.extend({
  context: async ({}, use, testInfo) => {
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), {
      channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: [
        `--disable-extensions-except=${ROOT}`,
        `--load-extension=${ROOT}`,
        '--disable-features=DisableLoadExtensionCommandLineSwitch',
      ],
    });
    const serve = (name) => (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: page_(name) });
    await context.route('https://www.linkedin.com/**', serve('linkedin-mock.html'));
    await context.route('https://www.indeed.com/**', serve('indeed-mock.html'));
    await use(context);
    await context.close();
  },
});

/** Open the toolbar popup as a page. Its URL needs the extension's ID, which Chrome lists on chrome://extensions. */
async function openPopup(context) {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  const id = await page.locator('extensions-item').first().getAttribute('id');
  await page.goto(`chrome-extension://${id}/popup/popup.html`);
  return page;
}

const panelOf = (page) => page.locator('#ghost-job-detector');

test('shows a scored panel and badges on a LinkedIn search', async ({ page }) => {
  await page.goto(SEARCH);
  await expect(panelOf(page)).toContainText('Widget Tester · Acme Labs');
  await expect(panelOf(page)).toContainText('Fresh: posted 2 days ago.');
  await expect(page.locator('.gjd-badge')).toHaveText([/today/, /10mo old · reposted/, /2w old/]);
});

test('reads the posting age that Indeed does not display', async ({ page }) => {
  await page.goto('https://www.indeed.com/jobs?q=widget&vjk=aaaaaaaaaaaaaaa1');
  await expect(panelOf(page)).toContainText('Open for 30+ days.');
  await expect(page.locator('.gjd-badge')).toHaveCount(2);
});

test('an application is tracked in the popup, survives a reload, and can be undone', async ({ page, context }) => {
  await page.goto(SEARCH);
  await panelOf(page).getByRole('button', { name: 'I applied' }).click();
  await expect(panelOf(page)).toContainText('✓ Applied');

  await page.reload();
  await expect(panelOf(page)).toContainText('✓ Applied');

  const popup = await openPopup(context);
  await expect(popup.locator('.row')).toHaveCount(1);
  await expect(popup.locator('.row')).toContainText('Widget Tester');

  await panelOf(page).getByRole('button', { name: 'Undo' }).click();
  await expect(panelOf(page).getByRole('button', { name: 'I applied' })).toBeVisible();
});

test('CSV export neutralises spreadsheet formulas in job titles', async ({ context }) => {
  const popup = await openPopup(context);
  await popup.evaluate(() =>
    chrome.storage.local.set({
      'job:linkedin:1': {
        key: 'linkedin:1', site: 'linkedin', id: '1', title: '=HYPERLINK("http://bad.example","Click")', company: 'Acme',
        url: 'https://www.linkedin.com/jobs/view/1/', firstSeen: Date.now(), lastSeen: Date.now(), status: 'applied', appliedAt: Date.now(),
      },
    })
  );
  await popup.reload();
  const [download] = await Promise.all([popup.waitForEvent('download'), popup.getByRole('button', { name: 'Export CSV' }).click()]);
  const csv = fs.readFileSync(await download.path(), 'utf8');
  expect(csv).toContain(`"'=HYPERLINK(`);
});
