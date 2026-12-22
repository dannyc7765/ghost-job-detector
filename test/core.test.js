const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../src/core.js');

const DAY = G.DAY_MS;
const NOW = Date.UTC(2026, 11, 21);

test('parseAge reads LinkedIn and Indeed formats', () => {
  assert.equal(G.parseAge('2 weeks ago').days, 14);
  assert.equal(G.parseAge('2 weeks ago').unitDays, 7);
  assert.equal(G.parseAge('a month ago').days, 30);
  assert.equal(G.parseAge('1 day ago').days, 1);
  assert.ok(G.parseAge('5 hours ago').days < 1);
  assert.equal(G.parseAge('Just posted').days, 0);

  const re = G.parseAge('Reposted 3 days ago');
  assert.equal(re.days, 3);
  assert.equal(re.reposted, true);

  const plus = G.parseAge('Posted 30+ days ago');
  assert.equal(plus.days, 30);
  assert.equal(plus.plus, true);

  const line = G.parseAge('San Francisco, CA · 2 months ago · Over 100 applicants');
  assert.equal(line.days, 60);
  assert.equal(line.reposted, false);
});

test('parseAge ignores employer-activity text and junk', () => {
  assert.equal(G.parseAge('Active 2 days ago'), null);
  assert.equal(G.parseAge('We build data pipelines'), null);
  assert.equal(G.parseAge(''), null);
  // A "posted" reading wins over an unrelated earlier phrase
  assert.equal(G.parseAge('Company updated 1 day ago. Posted 3 weeks ago').days, 21);
});

test('parseApplicants', () => {
  assert.deepEqual(
    { count: G.parseApplicants('Over 100 applicants').count, lb: G.parseApplicants('Over 100 applicants').lowerBound },
    { count: 100, lb: true }
  );
  assert.equal(G.parseApplicants('47 applicants').count, 47);
  assert.equal(G.parseApplicants('Be among the first 25 applicants').count, 24);
  assert.equal(G.parseApplicants('Over 200 people clicked apply').count, 200);
  assert.equal(G.parseApplicants('1,204 applicants').count, 1204);
  assert.equal(G.parseApplicants('No numbers here'), null);
});

test('findEvergreen catches talent-pool language without false positives on "pipeline"', () => {
  const hits = G.findEvergreen('Join our talent community to hear about future opportunities.');
  assert.equal(hits.length, 2);
  assert.deepEqual(G.findEvergreen('You will build CI/CD pipelines and data pipelines in Python.'), []);
  assert.equal(G.findEvergreen('This is not a current opening; we keep your resume on file.').length, 2);
});

test('hasSalary', () => {
  assert.equal(G.hasSalary('$120K/yr - $150K/yr'), true);
  assert.equal(G.hasSalary('$45/hr'), true);
  assert.equal(G.hasSalary('Base pay: $95,000 – $130,000'), true);
  assert.equal(G.hasSalary('£50,000 per annum'), true);
  assert.equal(G.hasSalary('$40 - $125 an hour'), true);
  assert.equal(G.hasSalary('$78,000 to $92,000 per year'), true);
  assert.equal(G.hasSalary('Raised $1,200,000 in our Series A'), false);
  assert.equal(G.hasSalary('We manage $10-$12 billion in assets'), false);
  assert.equal(G.hasSalary('$2,000 sign-on bonus'), false);
  assert.equal(G.hasSalary('Competitive salary and benefits'), false);
  assert.equal(G.hasSalary('401(k) match'), false);
});

test('fingerprint matches the same role across messy listings', () => {
  assert.equal(
    G.fingerprint('Acme, Inc.', 'Software Engineer (Remote)'),
    G.fingerprint('ACME', 'software engineer')
  );
  assert.notEqual(G.fingerprint('Acme', 'Software Engineer'), G.fingerprint('Acme', 'Senior Software Engineer'));
  assert.equal(G.fingerprint('', 'Engineer'), null);
});

test('computeTimeline detects a reset posting date but tolerates coarse rounding', () => {
  // First saw it 45 days ago when it said "1 month ago" (estimated 30 days old then)
  const job = { originalPostedAt: NOW - 75 * DAY, originalUnitDays: 30 };
  // Today it says "2 days ago": it was refreshed
  assert.equal(G.computeTimeline(job, G.parseAge('2 days ago'), NOW).dateReset, true);
  // Today it says "2 months ago": consistent, no reset
  assert.equal(G.computeTimeline(job, G.parseAge('2 months ago'), NOW).dateReset, false);
  // Seen "1 month ago" two weeks ago, still "1 month ago" today: rounding, not a reset
  const job2 = { originalPostedAt: NOW - 44 * DAY, originalUnitDays: 30 };
  assert.equal(G.computeTimeline(job2, G.parseAge('1 month ago'), NOW).dateReset, false);
  // "30+ days" is a lower bound, so it can never prove a reset
  assert.equal(G.computeTimeline(job2, G.parseAge('Posted 30+ days ago'), NOW).dateReset, false);
  assert.equal(G.computeTimeline(null, G.parseAge('2 days ago'), NOW).trackedAgeDays, null);
});

test('scoreJob: fresh, transparent posting scores low', () => {
  const r = G.scoreJob({
    ageDays: 2, applicants: G.parseApplicants('Be among the first 25 applicants'),
    hasSalary: true, evergreen: [], priorPostings: 0,
  }, NOW);
  assert.equal(r.level, 'low');
  assert.equal(r.score, 0);
  assert.ok(r.reasons.every((x) => x.type === 'good' || x.type === 'info'));
});

test('scoreJob: old, reposted, talent-pool posting scores high with reasons', () => {
  const r = G.scoreJob({
    ageDays: 95, reposted: true, priorPostings: 2, earliestPriorSeen: NOW - 80 * DAY,
    applicants: G.parseApplicants('Over 100 applicants'), hasSalary: false,
    evergreen: G.findEvergreen('Join our talent pool'),
  }, NOW);
  assert.equal(r.level, 'high');
  assert.equal(r.score, 100);
  assert.equal(r.reasons[0].type, 'bad');
  assert.ok(r.reasons.some((x) => /talent pool/.test(x.text)));
});

test('scoreJob: tracked history overrides a refreshed "posted" date', () => {
  const r = G.scoreJob({ ageDays: 2, trackedAgeDays: 70, dateReset: true, hasSalary: true }, NOW);
  assert.ok(r.score >= 40);
  assert.ok(r.reasons.some((x) => /older than the/.test(x.text)));
});

test('scoreJob: closed postings are reported as closed, not scored', () => {
  const r = G.scoreJob({ closed: true }, NOW);
  assert.equal(r.level, 'closed');
  assert.equal(r.score, null);
});

test('scoreJob: a "fresh" listing of a role seen months ago is not called fresh', () => {
  const r = G.scoreJob({
    ageDays: 1, priorPostings: 1, earliestPriorSeen: NOW - 5 * DAY, roleAgeDays: 95,
    hasSalary: true, applicants: G.parseApplicants('12 applicants'),
  }, NOW);
  assert.ok(r.level !== 'low', `expected medium/high, got ${r.level} (${r.score})`);
  assert.ok(!r.reasons.some((x) => /Fresh/.test(x.text)));
  assert.ok(r.reasons.some((x) => /earlier listings/.test(x.text)));
});

test('aggregatorName flags reposting sites, not employers', () => {
  assert.equal(G.aggregatorName('RecruiterForge'), 'RecruiterForge');
  assert.equal(G.aggregatorName('Jobs via Dice'), 'Jobs via Dice');
  assert.equal(G.aggregatorName('Jobright.ai'), 'Jobright.ai');
  assert.equal(G.aggregatorName('Cognizant'), null);
  assert.equal(G.aggregatorName(''), null);
});

test('titleSimilarity groups near-duplicate titles but not different roles', () => {
  assert.ok(G.titleSimilarity('API Tester with SQL', 'API Test Engineer with SQL') >= 0.6);
  assert.ok(G.titleSimilarity('QA Analyst', 'QA Analyst II') >= 0.6);
  assert.ok(G.titleSimilarity('Junior QA Engineer', 'Senior Data Scientist') < 0.6);
  assert.ok(G.titleSimilarity('Software Engineer', 'Software Engineering Manager') < 0.6);
  assert.equal(G.titleSimilarity('', 'Engineer'), 0);
});

test('scoreJob: aggregator raises risk; off-site and similar postings are notes only', () => {
  const base = { ageDays: 20, hasSalary: false }; // scores above 0, so changes show
  const plain = G.scoreJob(base, NOW);
  const agg = G.scoreJob({ ...base, aggregator: 'RecruiterForge' }, NOW);
  assert.ok(agg.score > plain.score);
  assert.ok(agg.reasons.some((r) => /aggregator/.test(r.text)));

  const notes = G.scoreJob({ ...base, offsite: true, similarPostings: ['API Tester with SQL'] }, NOW);
  assert.equal(notes.score, plain.score);
  assert.ok(notes.reasons.some((r) => /off LinkedIn/.test(r.text)));
  assert.ok(notes.reasons.some((r) => /similar posting/.test(r.text)));
});

test('findEvergreen ignores phrases that describe growth or the work itself', () => {
  assert.deepEqual(G.findEvergreen('Future opportunities for advancement.'), []);
  assert.deepEqual(G.findEvergreen('We are always looking for ways to improve.'), []);
  assert.deepEqual(G.findEvergreen('You will manage our recruiting pipeline software.'), []);
});

test('scoreJob: one boilerplate talent-community line is a caution, not a verdict', () => {
  const base = { ageDays: 20, hasSalary: true };
  const plain = G.scoreJob(base, NOW).score;
  const weak = G.scoreJob({ ...base, evergreen: G.findEvergreen('Join our talent community.') }, NOW);
  const strong = G.scoreJob({ ...base, evergreen: G.findEvergreen('This is not a current opening.') }, NOW);
  assert.equal(weak.score - plain, 10);
  assert.equal(strong.score - plain, 30);
});

test('scoreJob: a missing posting date gives "not enough info", never a reassuring 0', () => {
  const r = G.scoreJob({ hasSalary: true }, NOW);
  assert.equal(r.level, 'unknown');
  assert.equal(r.score, null);
});

test('scoreJob: a month-old job is not described as a fresh one', () => {
  const r = G.scoreJob({ ageDays: 30, agePlus: true, hasSalary: true }, NOW);
  assert.equal(r.level, 'low');
  assert.doesNotMatch(r.verdict, /Apply soon/);
  assert.ok(r.reasons.some((x) => x.text === 'Open for 30+ days.'));
});

test('findRelistings: same place and recent only', () => {
  const job = { key: 'linkedin:1', site: 'linkedin', location: 'Atlanta, GA (Hybrid)' };
  const other = (key, location, daysAgo, site = 'linkedin') => ({ key, site, location, lastSeen: NOW - daysAgo * DAY });
  const found = G.findRelistings(job, [
    other('linkedin:1', 'Atlanta, GA', 1), // itself
    other('linkedin:2', 'Atlanta, GA 30309', 10),
    other('linkedin:3', 'Austin, TX', 10), // a second opening elsewhere
    other('linkedin:4', 'Atlanta, GA', 400), // most likely a new vacancy
    other('linkedin:5', undefined, 10), // saved before locations were recorded
    other('indeed:6', 'Atlanta, GA', 10, 'indeed'),
  ], NOW);
  assert.deepEqual(found.map((j) => j.key), ['linkedin:2', 'linkedin:5']);
});

test('thresholdError and normalizeSettings: bad or missing settings fall back to the defaults', () => {
  const ok = { fresh: 7, aging: 21, old: 45, stale: 80 };
  assert.equal(G.thresholdError(ok), null);
  assert.match(G.thresholdError({ ...ok, old: 21 }), /higher than the one before/);
  for (const bad of [NaN, 0, 7.5, 366, '7', undefined]) assert.match(G.thresholdError({ ...ok, fresh: bad }), /whole number/);
  assert.deepEqual(G.normalizeSettings({ thresholds: ok, hideHighRisk: true }), { thresholds: ok, hideHighRisk: true });
  for (const raw of [null, undefined, {}, { thresholds: { ...ok, stale: 1 }, hideHighRisk: 'yes' }]) {
    assert.deepEqual(G.normalizeSettings(raw), { thresholds: { ...G.DEFAULT_THRESHOLDS }, hideHighRisk: false });
  }
});

test('scoreJob: custom age thresholds move the age points', () => {
  const strict = { fresh: 3, aging: 7, old: 14, stale: 21 };
  assert.equal(G.scoreJob({ ageDays: 25 }, NOW).score, 8);
  assert.equal(G.scoreJob({ ageDays: 25 }, NOW, strict).score, 40);
  const patient = { fresh: 30, aging: 100, old: 200, stale: 300 };
  assert.equal(G.scoreJob({ ageDays: 40 }, NOW, patient).score, 8);
  assert.match(G.scoreJob({ ageDays: 40 }, NOW, patient).verdict, /active posting/);
});

test('"30+ days" is a minimum, so it is never called fresh however high the thresholds are', () => {
  const patient = { fresh: 60, aging: 100, old: 200, stale: 300 };
  const r = G.scoreJob({ ageDays: 30, agePlus: true }, NOW, patient);
  assert.equal(r.score, 8);
  assert.ok(!r.reasons.some((x) => /Fresh/.test(x.text)));
  assert.doesNotMatch(r.verdict, /active posting/);
  assert.equal(G.ageTone({ days: 30, plus: true }, patient), 'neutral');
  assert.equal(G.ageTone({ days: 30, plus: false }, patient), 'good');
});

test('ageTone follows the thresholds, and a repost is at least a warning', () => {
  assert.deepEqual([2, 14, 30, 60].map((days) => G.ageTone({ days })), ['good', 'neutral', 'warn', 'bad']);
  assert.equal(G.ageTone({ days: 2, reposted: true }), 'warn');
  assert.equal(G.ageTone({ days: 60, reposted: true }), 'bad');
});

test('shouldHide: only scored high-risk jobs you have not applied to, and only when switched on', () => {
  const on = { hideHighRisk: true, thresholds: { ...G.DEFAULT_THRESHOLDS } };
  assert.equal(G.shouldHide({ level: 'high', status: 'seen' }, on), true);
  assert.equal(G.shouldHide({ level: 'high', status: 'seen' }, { ...on, hideHighRisk: false }), false);
  assert.equal(G.shouldHide({ level: 'high', status: 'applied' }, on), false);
  for (const level of ['medium', 'low', 'unknown', 'closed']) assert.equal(G.shouldHide({ level, status: 'seen' }, on), false);
  assert.equal(G.shouldHide(undefined, on), false);
  // A score from other thresholds is out of date, so it doesn't hide anything.
  const strict = { fresh: 3, aging: 7, old: 14, stale: 21 };
  const job = { level: 'high', status: 'seen', scoredWith: strict };
  assert.equal(G.shouldHide(job, on), false);
  assert.equal(G.shouldHide(job, { ...on, thresholds: { ...strict } }), true);
});
