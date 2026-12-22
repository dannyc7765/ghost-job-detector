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
  // STRONG phrases say so outright. WEAK ones also turn up in real postings ("join our talent
  // community" footers), so one alone counts for less. See scoreJob.
  const EVERGREEN_STRONG = [
    /evergreen (role|position|requisition|req|posting|opening)/i,
    /(is|this is) not (an? )?(current|active|immediate) (opening|vacancy|position|role)/i,
    /no (current|immediate) (openings?|vacanc(y|ies))/i,
    /as (positions|roles|openings|opportunities) become available/i,
    /(keep|retain) your (resume|application|cv) on file/i,
    /(resume|application|cv)s? (will|may) be (kept|retained|held) on file/i,
    /pipeline (of (talent|candidates|applicants)|for (future|upcoming))/i,
    /(build|building|grow|growing) (our|a) (talent |candidate )?pipeline/i,
  ];
  const EVERGREEN_WEAK = [
    /talent (pool|community|network|pipeline)/i,
    // "future opportunities", but not "future opportunities for advancement"
    /(future|upcoming) (opportunities|openings|vacancies|roles|positions|hiring needs)(?! (for|to) (career|advance|advancement|growth|grow|promotion|learn|develop))/i,
    /always (looking for|accepting|hiring|interested in)( [\w-]+){0,3} (talent|people|candidates|applicants|applications|engineers|developers|analysts|individuals)/i,
    /general application\b/i,
    /(ongoing|continuous) (recruitment|recruiting|hiring)/i,
  ];

  /** Returns the distinct evergreen phrases found (lowercased, as written), strongest first. */
  function findEvergreen(text) {
    if (!text) return [];
    const t = String(text).replace(/\s+/g, ' ');
    const hits = [];
    for (const re of [...EVERGREEN_STRONG, ...EVERGREEN_WEAK]) {
      const m = t.match(re);
      if (!m) continue;
      const phrase = m[0].toLowerCase();
      // Skip overlapping matches ("talent pipeline" vs "building a talent pipeline")
      if (hits.some((h) => h.includes(phrase) || phrase.includes(h))) continue;
      hits.push(phrase);
    }
    return hits;
  }

  const isStrongEvergreen = (phrases) =>
    phrases.length >= 2 || phrases.some((p) => EVERGREEN_STRONG.some((re) => re.test(p)));

  const MONEY = String.raw`(?:[$£€]|USD ?|GBP ?|EUR ?)\d[\d,]*(?:\.\d+)?(?: ?[kK]\b)?`;
  const PER = String.raw`(?:\/ ?|per |an? )(?:hr|hour|yr|year|annum|month|week|day)\b|annually|hourly`;
  const SALARY_RES = [
    new RegExp(`${MONEY} ?(?:\\/ ?(?:yr|hr) ?)?(?:-|–|—|to) ?(?:[$£€])?\\d[\\d,]*(?:\\.\\d+)?`, 'i'), // $40 - $125, $78,000 to $92,000
    new RegExp(`${MONEY} ?(?:${PER})`, 'i'), // $45/hr, $90,000 per year
    new RegExp(`(?:salary|compensation|base pay|pay rate|pay range)[^.$£€]{0,40}${MONEY}`, 'i'), // Salary: $90,000
  ];

  /** True when the text states pay. Funding rounds, revenue and bonuses don't count. */
  function hasSalary(text) {
    if (!text) return false;
    const t = String(text).replace(/\s+/g, ' ').replace(/[$£€]\d[\d,.]*(?: ?[-–] ?[$£€]?\d[\d,.]*)? ?(?:million|billion|mm|[mb])\b/gi, ' ');
    return SALARY_RES.some((re) => re.test(t));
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

  const normalizeLocation = (s) =>
    String(s || '').toLowerCase().replace(/\(.*?\)|\b\d{5}\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

  const RELIST_WINDOW_DAYS = 120;

  /**
   * Which of `others` (same company and title) are earlier listings of `job`?
   * Not ones known to be in a different place (that's a second opening), and not ones last seen
   * so long ago that this is more likely a new vacancy than the old one relisted.
   */
  function findRelistings(job, others, now) {
    const here = normalizeLocation(job.location);
    return others.filter((o) => {
      const there = normalizeLocation(o.location);
      const samePlace = !here || !there || here === there;
      return o.key !== job.key && o.site === job.site && samePlace && now - o.lastSeen <= RELIST_WINDOW_DAYS * DAY_MS;
    });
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
  // Settings
  // ---------------------------------------------------------------------------

  // Posting ages, in days, where the score and the badge colour change.
  const DEFAULT_THRESHOLDS = Object.freeze({ fresh: 14, aging: 30, old: 60, stale: 90 });
  const THRESHOLD_NAMES = Object.keys(DEFAULT_THRESHOLDS);
  const MAX_THRESHOLD_DAYS = 365;

  /** What's wrong with these thresholds, in words the user can act on, or null if they're fine. */
  function thresholdError(t) {
    const values = THRESHOLD_NAMES.map((name) => t && t[name]);
    if (!values.every((v) => Number.isInteger(v) && v >= 1 && v <= MAX_THRESHOLD_DAYS)) {
      return `Each age must be a whole number of days from 1 to ${MAX_THRESHOLD_DAYS}.`;
    }
    if (values.some((v, i) => i > 0 && v <= values[i - 1])) return 'Each age must be higher than the one before it.';
    return null;
  }

  /** Complete, valid settings from whatever is in storage. Anything missing or invalid gets its default. */
  function normalizeSettings(raw) {
    const t = raw && raw.thresholds;
    const from = thresholdError(t) ? DEFAULT_THRESHOLDS : t;
    return {
      thresholds: Object.fromEntries(THRESHOLD_NAMES.map((name) => [name, from[name]])),
      hideHighRisk: Boolean(raw && raw.hideHighRisk === true),
    };
  }

  /** Badge colour for a posting age. "30+ days" is only a minimum, so it is never called fresh. */
  function ageTone(age, thresholds = DEFAULT_THRESHOLDS) {
    if (age.days >= thresholds.old) return 'bad';
    if (age.days >= thresholds.aging || age.reposted) return 'warn';
    return age.days < thresholds.fresh && !age.plus ? 'good' : 'neutral';
  }

  /**
   * Hide this stored job from search results? Never one you applied to, one without a score, or one
   * scored with other age thresholds: that score is out of date. Records from before thresholds
   * could be changed have no scoredWith, and used the defaults.
   */
  function shouldHide(job, settings) {
    if (!settings.hideHighRisk || !job || job.level !== 'high' || (job.status && job.status !== 'seen')) return false;
    const scoredWith = job.scoredWith || DEFAULT_THRESHOLDS;
    return THRESHOLD_NAMES.every((name) => scoredWith[name] === settings.thresholds[name]);
  }

  // ---------------------------------------------------------------------------
  // Scoring
  // ---------------------------------------------------------------------------

  function formatAge(days, plus) {
    if (days == null) return 'unknown';
    if (days < 1) return 'today';
    const d = Math.round(days);
    if (plus && d < 60) return `${d}+ days`;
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
   * thresholds: ages in days, as in DEFAULT_THRESHOLDS
   * Returns { score (0-100 or null), level, verdict, reasons: [{ type, text, points }] }
   * Every point added has a human-readable reason, so the score is never a black box.
   */
  function scoreJob(s, now = Date.now(), thresholds = DEFAULT_THRESHOLDS) {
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
    else if (age >= thresholds.stale) add(40, 'bad', `Open for ${ageText}. Roles open this long are often stale or never filled.`);
    else if (age >= thresholds.old) add(30, 'bad', `Open for ${ageText}. Many roles are filled by this point.`);
    else if (age >= thresholds.aging) add(20, 'bad', `Open for ${ageText}.`);
    else if (age >= thresholds.fresh || s.agePlus) add(8, 'warn', `Posted ${ageText} ago.`);
    else add(-10, 'good', `Fresh: posted ${age < 1 ? 'today' : `${ageText} ago`}.`);
    // Note: "30+ days" is only a minimum, so it is never called fresh, whatever the thresholds are.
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
      if (isStrongEvergreen(s.evergreen)) {
        add(30, 'bad', `Talent-pool language in the description (${quoted}). This may not be a real opening.`);
      } else {
        add(10, 'warn', `The description mentions ${quoted}. Often just boilerplate, but check that it names a specific opening.`);
      }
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
    if (a && a.count >= 100 && age != null && age >= thresholds.aging) {
      add(10, 'bad', `${capitalize(a.label)} and still open after ${formatAge(age)}. Real roles with that many applicants usually move faster.`);
    } else if (a && !a.lowerBound && a.count < 25) {
      add(-5, 'good', `Only ${a.label} so far. Applying early usually helps.`);
    } else if (a) {
      reasons.push({ type: 'info', text: `${capitalize(a.label)}.`, points: 0 });
    }

    if (s.hasSalary === true) add(-5, 'good', 'Pay range is listed.');
    else if (s.hasSalary === false) add(5, 'warn', 'No pay range listed.');

    score = Math.max(0, Math.min(100, Math.round(score)));
    const level = score >= 60 ? 'high' : score >= 30 ? 'medium' : age == null ? 'unknown' : 'low';
    const verdict = {
      unknown: 'Not enough information to judge. The posting date is missing, so check the company’s careers page.',
      high: 'Likely ghost or stale. Only apply if it’s a great fit, and try to reach a real person at the company first.',
      medium: 'Proceed with caution. Apply, but don’t count on this one.',
      low:
        age != null && age < thresholds.aging && !s.agePlus
          ? 'Looks like an active posting. Apply soon.'
          : 'Few ghost signs, but it isn’t new. Check it’s still on the company’s careers page.',
    }[level];
    if (level === 'unknown') score = null; // no number is better than a falsely reassuring 0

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
    findRelistings,
    aggregatorName,
    titleSimilarity,
    computeTimeline,
    DEFAULT_THRESHOLDS,
    MAX_THRESHOLD_DAYS,
    thresholdError,
    normalizeSettings,
    ageTone,
    shouldHide,
    scoreJob,
    formatAge,
    formatDate,
  };

  root.GJD = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
