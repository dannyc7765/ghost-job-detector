/*
 * End-to-end tests: the real extension in a real Chromium, on made-up job pages.
 * Requests to LinkedIn and Indeed are answered locally, so the tests don't depend on the live sites.
 */
const { test: base, expect, chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// Set EXTENSION_PATH to test an unzipped package instead of the source folder.
const EXTENSION = path.resolve(process.env.EXTENSION_PATH || ROOT);
const page_ = (name) => fs.readFileSync(path.join(ROOT, 'test', name), 'utf8');
const SEARCH = 'https://www.linkedin.com/jobs/search-results/?currentJobId=9000000001';

const test = base.extend({
  context: async ({}, use, testInfo) => {
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), {
      channel: process.env.CHROMIUM_PATH ? undefined : 'chromium',
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: [
        `--disable-extensions-except=${EXTENSION}`,
        `--load-extension=${EXTENSION}`,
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

/** Open one of the extension's own pages. Its ID comes from the welcome page, which opens on install. */
async function openOwn(context, file) {
  const welcome = await welcomePage(context);
  const page = await context.newPage();
  await page.goto(new URL(file, welcome.url()).href);
  return page;
}
const openPopup = (context) => openOwn(context, 'popup.html');

async function welcomePage(context) {
  const find = () => context.pages().find((p) => p.url().endsWith('/popup/welcome.html'));
  await expect.poll(() => Boolean(find()), { message: 'the welcome page opens on install' }).toBe(true);
  return find();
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

test('the welcome page opens on install and fits on one screen', async ({ context }) => {
  const page = await welcomePage(context);
  await page.setViewportSize({ width: 1280, height: 640 });
  await expect(page.getByRole('heading', { name: 'All data stays in this browser' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button')).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
  const opened = context.waitForEvent('page');
  await page.getByRole('button').click();
  await expect((await opened).getByRole('heading', { name: 'Settings' })).toBeVisible();
});

test('settings open from the popup, reject bad ages, and rescore the open job', async ({ page, context }) => {
  await page.goto(SEARCH);
  await expect(panelOf(page)).toContainText('Fresh: posted 2 days ago.');

  const popup = await openPopup(context);
  const opened = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Settings' }).click();
  const settings = await opened;
  const field = (name) => settings.locator(`input[name="${name}"]`);
  await expect(field('stale')).toHaveValue('90');

  await field('fresh').fill('40');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings.getByRole('status')).toHaveText('Each age must be higher than the one before it.');

  await field('fresh').fill('1');
  await field('aging').fill('2');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings.getByRole('status')).toHaveText('Saved.');
  await expect(panelOf(page)).toContainText('Open for 2 days.');

  await settings.reload();
  await expect(field('aging')).toHaveValue('2');
  await settings.getByRole('button', { name: 'Reset to defaults' }).click();
  await expect(field('aging')).toHaveValue('30');
  await expect(panelOf(page)).toContainText('Fresh: posted 2 days ago.');
});

test('saving settings is not a new sighting, and clearing all data leaves nothing behind', async ({ page, context }) => {
  await page.goto(SEARCH);
  await expect(panelOf(page)).toContainText('Fresh: posted 2 days ago.');
  const settings = await openOwn(context, 'settings.html');
  const stored = () => settings.evaluate(() => chrome.storage.local.get(null));

  // As if the page had been left open for 10 days.
  await settings.evaluate(async () => {
    const key = 'job:linkedin:9000000001';
    const job = (await chrome.storage.local.get(key))[key];
    for (const k of ['originalPostedAt', 'firstSeen', 'lastSeen']) job[k] -= 10 * 86400000;
    await chrome.storage.local.set({ [key]: job });
  });
  const before = (await stored())['job:linkedin:9000000001'];
  await settings.locator('input[name="aging"]').fill('20');
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await stored())['job:linkedin:9000000001'].scoredWith.aging).toBe(20);
  await page.waitForTimeout(1500); // longer than the content script's delay before it reads the page again
  const { dateReset, views, lastSeen } = (await stored())['job:linkedin:9000000001'];
  expect({ dateReset, views, lastSeen }).toEqual({ dateReset: false, views: before.views, lastSeen: before.lastSeen });

  const popup = await openPopup(context);
  popup.on('dialog', (d) => d.accept());
  await popup.getByRole('button', { name: 'Clear all data' }).click();
  await expect(settings.locator('input[name="aging"]')).toHaveValue('30');
  await page.waitForTimeout(1500);
  expect(await stored()).toEqual({});
});

test('high-risk jobs are hidden only when switched on, and never the one being viewed', async ({ page, context }) => {
  const settings = await openOwn(context, 'settings.html');
  await settings.evaluate(() => {
    const job = (id, extra) => ({ [`job:linkedin:${id}`]: { key: `linkedin:${id}`, site: 'linkedin', id, title: 'x', company: 'y', url: '', firstSeen: 1, lastSeen: 1, level: 'high', score: 80, status: 'seen', ...extra } });
    return chrome.storage.local.set({ ...job('9000000003'), ...job('9000000004', { status: 'applied', appliedAt: 1 }) });
  });
  await page.goto(SEARCH);
  const card = (title) => page.locator(`button[aria-label="Dismiss ${title} job"]`).locator('..');
  await expect(card('Sprocket Engineer')).toContainText('ghost risk 80');

  const toggle = settings.getByRole('checkbox');
  await toggle.check();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(card('Sprocket Engineer')).toBeHidden();
  await expect(card('Job Coach')).toBeVisible(); // applied
  await expect(card('Gadget Analyst')).toBeVisible(); // not scored

  await page.evaluate(() => history.pushState({}, '', '?currentJobId=9000000003'));
  await expect(card('Sprocket Engineer')).toBeVisible();
  await page.evaluate(() => history.pushState({}, '', '?currentJobId=9000000001'));
  await expect(card('Sprocket Engineer')).toBeHidden();

  await toggle.uncheck();
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(card('Sprocket Engineer')).toBeVisible();
});

test('the extension asks for no permission beyond storage and makes no network requests', async ({ page, context }) => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION, 'manifest.json'), 'utf8'));
  expect(manifest.permissions).toEqual(['storage']);
  expect(manifest.host_permissions).toBeUndefined();
  expect(manifest.optional_permissions).toBeUndefined();

  const requests = [];
  context.on('request', (r) => /^(https?|wss?):/.test(r.url()) && requests.push(r.url()));
  for (const file of ['welcome.html', 'settings.html', 'popup.html']) await openOwn(context, file);
  await page.goto(SEARCH);
  await expect(panelOf(page)).toContainText('Widget Tester');
  expect(requests).toEqual([SEARCH]);
});
