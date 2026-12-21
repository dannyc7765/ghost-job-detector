const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const SEARCH_URL = 'https://www.linkedin.com/jobs/search-results/?currentJobId=';

/** Open html at url and load the extension's scripts the way Chrome does. The page's own scripts never run. */
function openPage(t, html, url, scripts = ['src/core.js', 'src/adapters.js']) {
  const { window } = new JSDOM(html, { url, runScripts: 'outside-only' });
  t.after(() => window.close());
  for (const file of scripts) window.eval(read(file));
  return window;
}

/** { id: age label or null } for every card. */
function cardAges(window) {
  const out = {};
  for (const c of window.GJDAdapters.linkedin.cards()) {
    assert.ok(!(c.id in out), `card ${c.id} returned twice`);
    const age = window.GJD.parseAge(c.ageText);
    out[c.id] = age ? age.label.replace(/^(re)?posted /i, '') : null;
  }
  return out;
}

/** Run the whole content script with in-memory storage and wait for the panel. */
async function runExtension(t, html, url) {
  const window = openPage(t, html, url, []);
  const data = {};
  window.chrome = {
    storage: {
      onChanged: { addListener() {} },
      local: {
        async get(keys) {
          const wanted = keys == null ? Object.keys(data) : [].concat(keys);
          return Object.fromEntries(wanted.filter((k) => k in data).map((k) => [k, data[k]]));
        },
        async set(items) { Object.assign(data, items); },
      },
    },
  };
  for (const file of JSON.parse(read('manifest.json')).content_scripts[0].js) window.eval(read(file));
  const panel = () => window.document.getElementById('ghost-job-detector');
  for (let i = 0; i < 100 && !panel(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(panel(), 'panel was not shown');
  return { window, panelText: panel().shadowRoot.querySelector('.card').textContent };
}

// --- Saved LinkedIn page. Lives in fixtures/, which is git-ignored because it holds logged-in data. ---

const FIXTURE = 'fixtures/linkedin-search.html';
const EXPECTED = 'fixtures/linkedin-search.expected.json';
const missing = [FIXTURE, EXPECTED].filter((f) => !fs.existsSync(path.join(ROOT, f)));
const skip = missing.length ? `missing ${missing.join(', ')}` : false;

test('LinkedIn fixture: selected job has title, company, age and applicants', { skip }, (t) => {
  const { selected } = JSON.parse(read(EXPECTED));
  const job = openPage(t, read(FIXTURE), SEARCH_URL + selected.id).GJDAdapters.linkedin.extract();
  assert.ok(job, 'no job extracted');
  assert.equal(job.id, selected.id);
  assert.equal(job.title, selected.title);
  assert.equal(job.company, selected.company);
  assert.equal(job.age?.days, selected.ageDays);
  assert.equal(job.applicants?.count, selected.applicants);
  assert.equal(job.applicants?.lowerBound, selected.applicantsLowerBound);
  assert.equal(job.closed, false);
  assert.ok(job.description.length > 1000, 'description too short');
});

test('LinkedIn fixture: every search card is found with its ID and age', { skip }, (t) => {
  const { selected, cards } = JSON.parse(read(EXPECTED));
  assert.deepEqual(cardAges(openPage(t, read(FIXTURE), SEARCH_URL + selected.id)), cards);
});

test('LinkedIn fixture: the panel and card badges appear', { skip }, async (t) => {
  const { selected, cards } = JSON.parse(read(EXPECTED));
  const { window, panelText } = await runExtension(t, read(FIXTURE), SEARCH_URL + selected.id);
  assert.ok(panelText.includes(selected.title) && panelText.includes(selected.company));
  const withAge = Object.values(cards).filter(Boolean).length;
  assert.equal(window.document.querySelectorAll('.gjd-badge').length, withAge);
});

// --- Made-up page with the same structure, so these run everywhere. ---

const MOCK = read('test/linkedin-mock.html');
const openMock = (t, { html = MOCK, url = `${SEARCH_URL}9000000001` } = {}) => openPage(t, html, url);

test('LinkedIn: reads the selected job without class names', (t) => {
  const job = openMock(t).GJDAdapters.linkedin.extract();
  assert.ok(job, 'no job extracted');
  assert.equal(job.title, 'Widget Tester');
  assert.equal(job.company, 'Acme Labs');
  assert.equal(job.url, 'https://www.linkedin.com/jobs/view/9000000001/');
  assert.equal(job.age?.days, 2);
  assert.equal(job.applicants?.count, 100);
  assert.equal(job.closed, false);
  assert.equal(job.offsite, true);
  assert.match(job.description, /talent community/);
  assert.doesNotMatch(job.description, /Other job/);
});

test('LinkedIn: finds cards by Dismiss button, with IDs from links or the card key', (t) => {
  assert.deepEqual(cardAges(openMock(t)), {
    9000000001: null,
    9000000002: '5 hours ago',
    9000000003: '10 months ago',
    9000000004: '2 weeks ago',
  });
});

test('LinkedIn: a lone search result is not confused with the detail pane', (t) => {
  const window = openMock(t);
  const buttons = [...window.document.querySelectorAll('button[aria-label$=" job"]')];
  buttons.filter((b) => !/Gadget/.test(b.getAttribute('aria-label'))).forEach((b) => b.parentElement.remove());
  assert.deepEqual(cardAges(window), { 9000000002: '5 hours ago' });
});

test('LinkedIn: our own badge text is not read back as card text', (t) => {
  const window = openMock(t);
  const { el } = window.GJDAdapters.linkedin.cards().find((c) => c.id === '9000000002');
  el.insertAdjacentHTML('beforeend', '<div class="gjd-badge">👻 reposted</div>');
  const { ageText } = window.GJDAdapters.linkedin.cards().find((c) => c.id === '9000000002');
  assert.equal(window.GJD.parseAge(ageText).reposted, false);
});

test('LinkedIn: reports stale while the detail pane still shows the previous job', (t) => {
  const job = openMock(t, { url: `${SEARCH_URL}9000000002` }).GJDAdapters.linkedin.extract();
  assert.equal(job?.stale, true);
});

test('LinkedIn: a missing age is not filled in from the description or other jobs', (t) => {
  const html = MOCK.replace('<span id="age">2 days ago</span>', '');
  const job = openMock(t, { html }).GJDAdapters.linkedin.extract();
  assert.equal(job?.title, 'Widget Tester');
  assert.equal(job.age, null);
});

test('LinkedIn: detects a closed job', (t) => {
  const html = MOCK.replace('<p id="status">', '<p id="status">No longer accepting applications');
  assert.equal(openMock(t, { html }).GJDAdapters.linkedin.extract()?.closed, true);
});

test('LinkedIn: reads a standalone job page whose title is not a link', (t) => {
  const html = MOCK.replace(/<a id="title-link"[^>]*>(.*?)<\/a>/, '<span>$1</span>');
  const job = openMock(t, { html, url: 'https://www.linkedin.com/jobs/view/widget-tester-9000000001/' }).GJDAdapters.linkedin.extract();
  assert.equal(job?.id, '9000000001');
  assert.equal(job.title, 'Widget Tester');
  assert.equal(job.company, 'Acme Labs');
  assert.equal(job.age?.days, 2);
});

test('LinkedIn: no selected job means nothing to extract', (t) => {
  assert.equal(openMock(t, { url: 'https://www.linkedin.com/feed/' }).GJDAdapters.linkedin.extract(), null);
});

test('Indeed: still reads a job and its cards after the move', (t) => {
  const html = `<ul><li><a data-jk="abc123">Baker</a><span class="date">Posted 3 days ago</span></li></ul>
    <div id="viewJobSSRRoot"><h1>Baker - job post</h1><div data-company-name="true">Breadco</div>
    <p>Posted 3 days ago</p>
    <div id="jobDescriptionText">Bake bread.</div></div>`;
  const { indeed } = openPage(t, html, 'https://www.indeed.com/viewjob?jk=abc123').GJDAdapters;
  const job = indeed.extract();
  assert.equal(job.title, 'Baker');
  assert.equal(job.company, 'Breadco');
  assert.equal(job.age.days, 3);
  assert.equal(indeed.cards()[0].id, 'abc123');
});
