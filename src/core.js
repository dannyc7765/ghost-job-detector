/*
 * Ghost Job Detector — core logic.
 *
 * Pure functions only: no DOM, no chrome.* APIs. That keeps every rule here
 * unit-testable in Node (see test/core.test.js). The file runs two ways:
 *   - in the browser as a classic content script, exposing globalThis.GJD
 *   - in Node via require(), for the tests
 */
(function (root) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;

  // ---------------------------------------------------------------------------
  // Parsing: turn the text a job site shows into structured signals
  // ---------------------------------------------------------------------------

  function unitToDays(unit) {
    const u = unit.toLowerCase();
    if (u.startsWith('mi')) return 1 / 1440;
    if (u.startsWith('h')) return 1 / 24;
    if (u.startsWith('d')) return 1;
    if (u.startsWith('w')) return 7;
    if (u.startsWith('mo')) return 30;
    if (u.startsWith('y')) return 365;
    return null;
  }

  // "2 weeks ago", "Reposted 3 days ago", "Posted 30+ days ago", "a month ago"
  const AGE_RE =
    /\b(reposted|posted|active|updated)?\s*\b(an?|one|\d+)(\+)?\s*(minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)\s+ago\b/gi;
  const JUST_POSTED_RE = /\b(just posted|posted just now|posted today|\d+\s+seconds?\s+ago|moments? ago)\b/i;

  /**
   * Parse a posting age out of arbitrary page text.
   * Returns { days, unitDays, plus, reposted, label } or null.
   * "Active N days ago" (Indeed) describes employer activity, not posting age, so it is skipped.
   */
  function parseAge(text) {
    if (!text) return null;
    const t = String(text).replace(/\s+/g, ' ');
    const repostedAnywhere = /\breposted\b/i.test(t);

    let best = null;
    for (const m of t.matchAll(AGE_RE)) {
      const prefix = (m[1] || '').toLowerCase();
      if (prefix === 'active' || prefix === 'updated') continue;
      const n = /^\d+$/.test(m[2]) ? parseInt(m[2], 10) : 1;
      const unitDays = unitToDays(m[4]);
      if (unitDays == null) continue;
      const candidate = {
        days: n * unitDays,
        unitDays: Math.max(unitDays, 1),
        plus: Boolean(m[3]),
        reposted: prefix === 'reposted' || repostedAnywhere,
        label: m[0].trim(),
      };
      // Prefer an explicit "posted"/"reposted" reading; otherwise keep the first one found.
      if (!best || (prefix && !best._prefixed)) {
        best = candidate;
        best._prefixed = Boolean(prefix);
      }
      if (best._prefixed) break;
    }
    if (best) {
      delete best._prefixed;
      return best;
    }
    if (JUST_POSTED_RE.test(t)) {
      return { days: 0, unitDays: 1, plus: false, reposted: repostedAnywhere, label: 'just posted' };
    }
    return null;
  }

  const toInt = (s) => parseInt(String(s).replace(/,/g, ''), 10);

  /** "Over 100 applicants", "47 applicants", "Be among the first 25 applicants", "57 people clicked apply" */
  function parseApplicants(text) {
    if (!text) return null;
    const t = String(text).toLowerCase().replace(/\s+/g, ' ');
    let m = t.match(/among the first (\d[\d,]*) applicants/);
    if (m) {
      const n = toInt(m[1]);
      return { count: Math.max(0, n - 1), lowerBound: false, label: `fewer than ${n} applicants` };
    }
    m = t.match(/(?:over|more than) (\d[\d,]*) (applicants|people clicked apply)/);
    if (m) return { count: toInt(m[1]), lowerBound: true, label: `over ${toInt(m[1])} ${m[2]}` };
    m = t.match(/\b(\d[\d,]*)(\+)? (applicants|people clicked apply)/);
    if (m) return { count: toInt(m[1]), lowerBound: Boolean(m[2]), label: `${m[1]}${m[2] || ''} ${m[3]}` };
    return null;
  }

  // Language that signals "we're collecting resumes", not "we're hiring for this seat".
  // Deliberately specific: plain "pipeline" appears in half of all engineering job descriptions.
  const EVERGREEN_PATTERNS = [
    /talent (pool|community|network|pipeline)/i,
    /(future|upcoming|potential) (opportunities|openings|vacancies|roles|positions|hiring needs)/i,
    /(candidate|applicant|hiring|recruiting) pipeline/i,
    /pipeline of (talent|candidates|applicants)/i,
    /(build|building|grow|growing) (our|a) (talent )?pipeline/i,
    /evergreen (role|position|requisition|req|posting|opening)/i,
    /always (looking for|accepting|hiring|interested in)/i,
    /general (application|interest|consideration)/i,
    /(is|this is) not (an? )?(current|active|immediate) (opening|vacancy|position|role)/i,
    /no (current|immediate) (openings?|vacanc(y|ies))/i,
    /(ongoing|continuous) (recruitment|recruiting|hiring)/i,
    /as (positions|roles|openings|opportunities) become available/i,
    /keep your (resume|application|cv) on file/i,
    /(resume|application|cv)s? (will|may) be (kept|retained|held) on file/i,
  ];

  /** Returns the distinct evergreen phrases found (lowercased, as written). */
  function findEvergreen(text) {
    if (!text) return [];
    const hits = [];
    for (const re of EVERGREEN_PATTERNS) {
      const m = String(text).match(re);
      if (!m) continue;
      const phrase = m[0].toLowerCase();
      // Skip overlapping matches ("talent pipeline" vs "building a talent pipeline")
      if (hits.some((h) => h.includes(phrase) || phrase.includes(h))) continue;
      hits.push(phrase);
    }
    return hits;
  }

  /** True when the text contains an actual pay figure or explicit pay range. */
  function hasSalary(text) {
    if (!text) return false;
    const t = String(text);
    return (
      /[$£€]\s?\d{1,3}(,\d{3})+/.test(t) || // $120,000
      /[$£€]\s?\d+(\.\d+)?\s?[kK]\b/.test(t) || // $120K
      /[$£€]\s?\d+(\.\d+)?\s*(\/|per )\s*(hr|hour|yr|year|annum)/i.test(t) || // $45/hr
      /\b\d+(\.\d+)?[kK]\s*\/\s*yr\b/.test(t) // 120K/yr
    );
  }

  // ---------------------------------------------------------------------------
  // Identity: recognise the "same" job across different listing IDs
  // ---------------------------------------------------------------------------

  function normalizeCompany(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/\b(inc|incorporated|llc|l l c|ltd|limited|corp|corporation|co|company|plc|gmbh|the)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeTitle(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, ' ')
      .replace(/\b(remote|hybrid|on-?site|in-?office|work from home|wfh)\b/g, ' ')
      .replace(/[^a-z0-9+# ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function fingerprint(company, title) {
    const c = normalizeCompany(company);
    const t = normalizeTitle(title);
    return c && t ? `${c}|${t}` : null;
  }

  // Companies that repost other employers' jobs. The real listing lives on the employer's site.
  const AGGREGATORS = ['recruiterforge', 'jobright ai', 'lensa', 'talentify io', 'jooble', 'adzuna'];

  /** The aggregator's display name if this "company" is a job aggregator, else null. */
  function aggregatorName(company) {
    const c = normalizeCompany(company);
    if (!c) return null;
    if (/^jobs via /.test(c) || AGGREGATORS.includes(c)) return String(company).trim();
    return null;
  }

  const TITLE_STOPWORDS = new Set(['with', 'and', 'of', 'for', 'the', 'a', 'an', 'in', 'to', 'i', 'ii', 'iii', '1', '2', '3']);
  const stem = (w) => (w.length > 5 ? w.replace(/(ing|er|s)$/, '') : w);

  /** Jaccard similarity (0-1) of the meaningful words in two job titles. */
  function titleSimilarity(a, b) {
    const words = (t) => new Set(normalizeTitle(t).split(' ').filter((w) => w && !TITLE_STOPWORDS.has(w)).map(stem));
    const x = words(a);
    const y = words(b);
    if (!x.size || !y.size) return 0;
    let shared = 0;
    for (const w of x) if (y.has(w)) shared++;
    return shared / (x.size + y.size - shared);
  }

  // ---------------------------------------------------------------------------
  // Timeline: compare what the site says today with what we saw before
  // ---------------------------------------------------------------------------

  /**
   * job: the stored record ({ originalPostedAt, originalUnitDays }) or null
   * age: today's parseAge() result or null
   * Returns { trackedAgeDays, dateReset }.
   *
   * Sites show coarse ages ("1 month ago"), so a reset is only flagged when the
   * gap is bigger than the coarsest unit involved. With that tolerance, rounding
   * alone can't produce a false positive.
   */
  function computeTimeline(job, age, now) {
    const trackedAgeDays =
      job && job.originalPostedAt != null ? Math.max(0, (now - job.originalPostedAt) / DAY_MS) : null;
    let dateReset = Boolean(job && job.dateReset);
    if (age && !age.plus && trackedAgeDays != null) {
      const tolerance = Math.max((job && job.originalUnitDays) || 1, age.unitDays || 1) + 2;
      if (trackedAgeDays - age.days > tolerance) dateReset = true;
    }
    return { trackedAgeDays, dateReset };
  }

  // ---------------------------------------------------------------------------
  // Scoring
  // ---------------------------------------------------------------------------

  function formatAge(days, plus) {
    if (days == null) return 'unknown';
    if (days < 1) return 'today';
    const d = Math.round(days);
    let out;
    if (d < 14) out = `${d} day${d === 1 ? '' : 's'}`;
    else if (d < 60) out = `${Math.round(d / 7)} weeks`;
    else if (d < 365) out = `${Math.round(d / 30)} months`;
    else out = `${(d / 365).toFixed(1).replace(/\.0$/, '')} years`;
    return plus ? `${out}+` : out;
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  /**
   * signals: {
   *   ageDays, agePlus, trackedAgeDays, roleAgeDays, reposted, dateReset,
   *   priorPostings, earliestPriorSeen, applicants, evergreen, hasSalary, closed,
 *   aggregator (name or null), offsite (bool), similarPostings ([titles])
   * }
   * Returns { score (0-100 or null), level, verdict, reasons: [{ type, text, points }] }
   * Every point added has a human-readable reason, so the score is never a black box.
   */
  function scoreJob(s, now = Date.now()) {
    if (s.closed) {
      return {
        score: null,
        level: 'closed',
        verdict: 'This posting is closed. Skip it.',
        reasons: [{ type: 'info', text: 'The site says this job is no longer accepting applications.', points: 0 }],
      };
    }

    const reasons = [];
    let score = 0;
    const add = (points, type, text) => {
      score += points;
      reasons.push({ type, text, points });
    };

    // 1. Age. If our own history proves it's older than the site claims, trust our history.
    // roleAgeDays: how long this same role has existed across *other* listings you've seen.
    const shown = s.ageDays;
    const tracked = s.trackedAgeDays;
    let age = shown == null ? tracked : tracked == null ? shown : Math.max(shown, tracked);
    const olderThanShown = tracked != null && shown != null && tracked > shown + 2;
    const relisted = s.roleAgeDays != null && (age == null || s.roleAgeDays > age + 2);
    if (relisted) age = s.roleAgeDays;
    const ageText = relisted
      ? `at least ${formatAge(age)} counting earlier listings of the same role`
      : olderThanShown
        ? `at least ${formatAge(age)} (older than the "${formatAge(shown, s.agePlus)}" shown)`
        : formatAge(age, s.agePlus);

    if (age == null) add(0, 'info', "Couldn't read the posting age on this page.");
    else if (age >= 90) add(40, 'bad', `Open for ${ageText}. Roles open 3+ months are often stale or never filled.`);
    else if (age >= 60) add(30, 'bad', `Open for ${ageText}. Most real roles fill or close within 6–8 weeks.`);
    else if (age >= 30) add(20, 'bad', `Open for ${ageText}.`);
    else if (age >= 14) add(8, 'warn', `Posted ${ageText} ago.`);
    else add(-10, 'good', `Fresh: posted ${age < 1 ? 'today' : `${ageText} ago`}.`);
    // Note: when relisted/olderThanShown, age has already been raised, so a relisted role is never called "fresh".


    // 2. Reposting behaviour
    if (s.reposted) {
      add(20, 'bad', 'Marked "Reposted". It was relisted instead of filled, or bumped to stay at the top of search.');
    }
    if (s.dateReset) {
      add(20, 'bad', "The posting date has reset since you first saw it. It's older than it looks.");
    }
    if (s.priorPostings > 0) {
      const n = s.priorPostings;
      const since = s.earliestPriorSeen ? `, first on ${formatDate(s.earliestPriorSeen)}` : '';
      add(
        Math.min(30, 15 + 5 * (n - 1)),
        'bad',
        `You've seen this exact role at this company under ${n} other listing${n === 1 ? '' : 's'}${since}. ` +
          'Constant relisting is a classic ghost pattern (big companies do sometimes hire for several identical seats).'
      );
    }

    // 3. Description language
    if (s.evergreen && s.evergreen.length) {
      const quoted = s.evergreen.slice(0, 3).map((p) => `"${p}"`).join(', ');
      add(30, 'bad', `Talent-pool language in the description (${quoted}). This may not be a real opening.`);
    }

    // 4. Who posted it and how
    if (s.aggregator) {
      add(15, 'bad', `Posted by ${s.aggregator}, a job aggregator, not the employer. Find the original on the company's own careers site and apply there.`);
    }
    if (s.offsite) {
      reasons.push({ type: 'info', text: "Responses are managed off LinkedIn. Apply on the company's own site.", points: 0 });
    }
    if (s.similarPostings && s.similarPostings.length) {
      const n = s.similarPostings.length;
      const quoted = s.similarPostings.slice(0, 2).map((t) => `"${t}"`).join(', ');
      reasons.push({
        type: 'info',
        text: `This company has ${n} similar posting${n === 1 ? '' : 's'} you've seen (${quoted}). Could be several real openings, or the same role listed twice.`,
        points: 0,
      });
    }

    // 5. Competition and transparency
    const a = s.applicants;
    if (a && a.count >= 100 && age != null && age >= 30) {
      add(10, 'bad', `${capitalize(a.label)} and still open after ${formatAge(age)}. Real roles with that many applicants usually move faster.`);
    } else if (a && !a.lowerBound && a.count < 25) {
      add(-5, 'good', `Only ${a.label} so far. Early applications actually get read.`);
    } else if (a) {
      reasons.push({ type: 'info', text: `${capitalize(a.label)}.`, points: 0 });
    }

    if (s.hasSalary === true) add(-5, 'good', 'Pay range is listed.');
    else if (s.hasSalary === false) add(5, 'warn', 'No pay range listed.');

    score = Math.max(0, Math.min(100, Math.round(score)));
    const level = score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low';
    const verdict = {
      high: 'Likely ghost or stale. Only apply if it’s a great fit, and try to reach a real person at the company first.',
      medium: 'Proceed with caution. Apply, but don’t count on this one.',
      low: 'Looks like an active posting. Apply soon.',
    }[level];

    // Show the most important reasons first.
    const order = { bad: 0, warn: 1, good: 2, info: 3 };
    reasons.sort((x, y) => order[x.type] - order[y.type] || Math.abs(y.points) - Math.abs(x.points));
    return { score, level, verdict, reasons };
  }

  function capitalize(s) {
    return s ? s[0].toUpperCase() + s.slice(1) : s;
  }

  const api = {
    DAY_MS,
    parseAge,
    parseApplicants,
    findEvergreen,
    hasSalary,
    normalizeCompany,
    normalizeTitle,
    fingerprint,
    aggregatorName,
    titleSimilarity,
    computeTimeline,
    scoreJob,
    formatAge,
    formatDate,
  };

  root.GJD = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
