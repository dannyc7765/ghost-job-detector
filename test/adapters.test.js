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

// --- Whole pages. test/synthetic/ holds made-up ones, so these always run. Real saved pages in
// fixtures/ (git-ignored: logged-in data) get the same checks on machines that have them. ---

const has = (file) => fs.existsSync(path.join(ROOT, file));

for (const dir of ['test/synthetic', 'fixtures']) {
  const page = `${dir}/linkedin-search.html`;
  const expected = `${dir}/linkedin-search.expected.json`;
  if (dir === 'fixtures' && !(has(page) && has(expected))) continue;

  test(`${page}: selected job has title, company, age and applicants`, (t) => {
    const { selected } = JSON.parse(read(expected));
    const job = openPage(t, read(page), SEARCH_URL + selected.id).GJDAdapters.linkedin.extract();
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

  test(`${page}: every search card is found with its ID and age`, (t) => {
    const { selected, cards } = JSON.parse(read(expected));
    assert.deepEqual(cardAges(openPage(t, read(page), SEARCH_URL + selected.id)), cards);
  });

  test(`${page}: the panel and card badges appear`, async (t) => {
    const { selected, cards } = JSON.parse(read(expected));
    const { window, panelText } = await runExtension(t, read(page), SEARCH_URL + selected.id);
    assert.ok(panelText.includes(selected.title) && panelText.includes(selected.company));
    const withAge = Object.values(cards).filter(Boolean).length;
    assert.equal(window.document.querySelectorAll('.gjd-badge').length, withAge);
  });
}

// For saved pages only structure is asserted, so no page content ends up in the repo.
// For made-up pages the exact values are known, and checked too.
const PAGES = [
  ['linkedin', 'linkedin-job.html', (html) => `https://www.linkedin.com/jobs/view/${html.match(/jobs\/view\/(\d{6,})/)[1]}/`,
    { title: 'Release Engineer', company: 'Marlowe Grid', location: 'Northam', days: 60 }],
  ['indeed', 'indeed-job.html', (html) => `https://www.indeed.com/viewjob?jk=${html.match(/"jobKey":"([0-9a-f]{16})"/)[1]}`,
    { title: 'Support Engineer', company: 'Osprey Ledger', location: 'Riverton, OH', days: 12 }],
  ['indeed', 'indeed-search.html', (html) => `https://www.indeed.com/jobs?q=x&vjk=${html.match(/"jobKey":"([0-9a-f]{16})"/)[1]}`,
    { title: 'Support Engineer', company: 'Osprey Ledger', location: 'Riverton, OH', days: 12 }],
];
for (const dir of ['test/synthetic', 'fixtures']) {
  for (const [site, name, urlFor, known] of PAGES) {
    const file = `${dir}/${name}`;
    if (dir === 'fixtures' && !has(file)) continue;
    test(`${file}: every field is read`, (t) => {
      const html = read(file);
      const window = openPage(t, html, urlFor(html));
      const job = window.GJDAdapters[site].extract();
      assert.ok(job && !job.stale, 'no job extracted');
      for (const field of ['title', 'company', 'location', 'age']) assert.ok(job[field], `${field} is missing`);
      assert.ok(window.document.title.includes(job.title) || site === 'indeed');
      assert.ok(job.description.length > 500, 'description too short');
      if (name.includes('search')) {
        const cards = window.GJDAdapters[site].cards();
        assert.ok(cards.length >= 5, `only ${cards.length} cards`);
        assert.ok(cards.every((c) => window.GJD.parseAge(c.ageText)), 'a card has no age');
      }
      if (dir === 'test/synthetic') {
        const { title, company, location, age } = job;
        assert.deepEqual({ title, company, location, days: age.days }, known);
      }
    });
  }
}

// --- Edge cases, on small made-up pages. ---

const MOCK = read('test/linkedin-mock.html');
const openMock = (t, { html = MOCK, url = `${SEARCH_URL}9000000001` } = {}) => openPage(t, html, url);

test('LinkedIn: reads the selected job without class names', (t) => {
  const job = openMock(t).GJDAdapters.linkedin.extract();
  assert.ok(job, 'no job extracted');
  assert.equal(job.title, 'Widget Tester');
  assert.equal(job.company, 'Acme Labs');
  assert.equal(job.location, 'Springfield');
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

test('LinkedIn: a badge icon inside the title element does not hide the title', (t) => {
  const html = MOCK.replace(/<a id="title-link"[^>]*>(.*?)<\/a>/, '$1<span> </span><a href="#"><span role="img" aria-label="Verified job"></span></a>');
  const job = openMock(t, { html, url: 'https://www.linkedin.com/jobs/view/9000000001/' }).GJDAdapters.linkedin.extract();
  assert.equal(job?.title, 'Widget Tester');
  assert.equal(job.company, 'Acme Labs');
});

const INDEED = read('test/indeed-mock.html');
const openIndeed = (t, { html = INDEED, id = 'aaaaaaaaaaaaaaa1' } = {}) =>
  openPage(t, html, `https://www.indeed.com/jobs?q=widget&vjk=${id}`).GJDAdapters.indeed;

test('Indeed: reads the job, with its age from the page data', (t) => {
  const job = openIndeed(t).extract();
  assert.equal(job.title, 'Widget Tester');
  assert.equal(job.company, 'Acme Labs');
  assert.equal(job.location, 'Springfield, IL');
  assert.equal(job.age.days, 30);
  assert.equal(job.age.plus, true);
  assert.match(job.description, /test plans/);
  assert.equal(job.closed, false);
});

test('Indeed: an unknown age stays unknown, even if the description mentions years', (t) => {
  const html = INDEED.replace(/<script[\s\S]*?<\/script>/g, '');
  assert.equal(openIndeed(t, { html }).extract().age, null);
});

test('Indeed: each visible card gets its own age, and hidden cards are ignored', (t) => {
  const cards = openIndeed(t).cards();
  assert.deepEqual([...cards].map((c) => [c.id, c.ageText]), [
    ['aaaaaaaaaaaaaaa1', '30+ days ago'],
    ['aaaaaaaaaaaaaaa2', '3 days ago'],
  ]);
});

test('Indeed: reports stale while the pane still shows the previous job', (t) => {
  assert.equal(openIndeed(t, { id: 'aaaaaaaaaaaaaaa2' }).extract().stale, true);
});

test('cards: item is the whole slot in the list, and never holds a second card', (t) => {
  const items = (window, site) => {
    const cards = window.GJDAdapters[site].cards();
    for (const c of cards) assert.equal(cards.filter((o) => c.item.contains(o.el)).length, 1);
    return Object.fromEntries(cards.map((c) => [c.id, c.item]));
  };
  const linkedin = items(openMock(t), 'linkedin');
  assert.equal(linkedin['9000000002'].getAttribute('role'), 'button');
  assert.equal(linkedin['9000000003'].className, 'q7');
  const indeed = items(openPage(t, INDEED, 'https://www.indeed.com/jobs?q=widget'), 'indeed');
  assert.ok(Object.values(indeed).every((el) => el.localName === 'li'));
});
