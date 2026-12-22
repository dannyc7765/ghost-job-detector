/*
 * Ghost Job Detector — content script.
 *
 * 1. Reads the job you're viewing (title, company, age, applicants, description).
 * 2. Records the sighting locally so it can spot reposts and reset dates over time.
 * 3. Shows a ghost-risk panel with the reasons behind the score.
 * 4. Adds small age/status badges to job cards in search results, and hides high-risk ones if asked to.
 *
 * Reading each site's HTML is the job of the adapters in src/adapters.js.
 */
(function () {
  'use strict';

  const G = globalThis.GJD;
  const Store = globalThis.GJDStore;
  const host = location.hostname;
  const SITE = host.includes('linkedin.com') ? 'linkedin' : host.includes('indeed.') ? 'indeed' : null;
  const Adapters = globalThis.GJDAdapters;
  if (!SITE || !G || !Store || !Adapters) return;
  const adapter = Adapters[SITE];
  const { cardAgeCache } = Adapters;
  let settings = G.normalizeSettings(null);

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  // ---------------------------------------------------------------------------
  // Recording + scoring
  // ---------------------------------------------------------------------------
  /** Score with the current settings: the full result, and the fields to store on the job. */
  function score(signals, now) {
    const { thresholds } = settings;
    const result = G.scoreJob(signals, now, thresholds);
    return { result, fields: { score: result.score, level: result.level, scoredWith: thresholds } };
  }

  async function recordSighting(ex) {
    const key = `${ex.site}:${ex.id}`;
    const now = Date.now();
    const fp = G.fingerprint(ex.company, ex.title);
    const estPostedAt = ex.age && !ex.age.plus ? now - ex.age.days * G.DAY_MS : null;

    let job = await Store.getJob(key);
    if (!job) {
      job = {
        key,
        site: ex.site,
        id: ex.id,
        title: ex.title,
        company: ex.company,
        location: ex.location || null,
        url: ex.url,
        fingerprint: fp,
        firstSeen: now,
        lastSeen: now,
        views: 1,
        status: 'seen',
        appliedAt: null,
        originalPostedAt: estPostedAt,
        originalUnitDays: estPostedAt != null ? ex.age.unitDays : null,
        dateReset: false,
      };
    } else {
      if (now - job.lastSeen > 30 * 60 * 1000) job.views = (job.views || 1) + 1;
      Object.assign(job, { lastSeen: now, title: ex.title, company: ex.company, fingerprint: fp });
      if (ex.location) job.location = ex.location;
      if (job.originalPostedAt == null && estPostedAt != null) {
        job.originalPostedAt = estPostedAt;
        job.originalUnitDays = ex.age.unitDays;
      }
    }

    const timeline = G.computeTimeline(job, ex.age, now);
    job.dateReset = timeline.dateReset;

    let siblings = [];
    if (fp) {
      await Store.addToIndex(fp, key);
      siblings = G.findRelistings(job, await Store.getJobsByFingerprint(fp), now);
    }

    // Other roles at the same company with a similar but not identical title, seen in the last 60 days.
    let similar = [];
    const co = G.normalizeCompany(ex.company);
    if (co) {
      await Store.addToCompanyIndex(co, key);
      similar = (await Store.getJobsByCompany(co)).filter(
        (j) =>
          j.key !== key &&
          j.site === ex.site &&
          j.fingerprint !== fp &&
          now - j.lastSeen < 60 * G.DAY_MS &&
          G.titleSimilarity(j.title, ex.title) >= 0.6
      );
    }

    const signals = {
      ageDays: ex.age ? ex.age.days : null,
      agePlus: ex.age ? ex.age.plus : false,
      trackedAgeDays: timeline.trackedAgeDays,
      reposted: Boolean(ex.age && ex.age.reposted),
      dateReset: job.dateReset,
      priorPostings: siblings.length,
      earliestPriorSeen: siblings.length ? Math.min(...siblings.map((j) => j.firstSeen)) : null,
      roleAgeDays: siblings.length
        ? Math.max(...siblings.map((j) => (now - (j.originalPostedAt != null ? j.originalPostedAt : j.firstSeen)) / G.DAY_MS))
        : null,
      applicants: ex.applicants,
      evergreen: G.findEvergreen(ex.description),
      hasSalary: G.hasSalary(ex.salaryText),
      closed: ex.closed,
      aggregator: G.aggregatorName(ex.company),
      offsite: Boolean(ex.offsite),
      similarPostings: similar.map((j) => j.title),
    };
    const scored = score(signals, now);
    Object.assign(job, scored.fields);
    return { job: await Store.saveSighting(job), result: scored.result, signals, now };
  }

  // ---------------------------------------------------------------------------
  // Floating panel (in a shadow root so the site's CSS can't break it)
  // ---------------------------------------------------------------------------
  let panelHost = null;
  let shadow = null;
  let collapsed = false;
  let current = null; // { job, result, signals, now }

  const PANEL_CSS = `
    :host { all: initial; }
    .card { font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #1f2328; background: #fff; width: 330px; border-radius: 12px; overflow: hidden;
      box-shadow: 0 10px 30px rgba(0,0,0,.20), 0 0 0 1px rgba(0,0,0,.06); border-top: 4px solid var(--c); }
    .low { --c: #1a7f37; } .medium { --c: #b35900; } .high { --c: #cf222e; } .closed, .unknown { --c: #6e7781; }
    .head { display: flex; gap: 10px; align-items: center; padding: 10px 12px; cursor: pointer; }
    .score { width: 42px; height: 42px; border-radius: 50%; background: var(--c); color: #fff; font-weight: 700;
      font-size: 15px; display: flex; align-items: center; justify-content: center; flex: none; }
    .titles { min-width: 0; flex: 1; }
    .label { font-weight: 700; color: var(--c); font-size: 14px; }
    .job { color: #57606a; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .toggle { border: 0; background: none; font-size: 18px; color: #57606a; cursor: pointer; padding: 0 4px; line-height: 1; }
    .body { padding: 0 12px 12px; }
    .verdict { margin: 0 0 8px; font-weight: 600; }
    ul { list-style: none; margin: 0 0 10px; padding: 0; max-height: 220px; overflow: auto; }
    li { padding: 4px 0 4px 22px; position: relative; border-top: 1px solid #f0f2f4; }
    li::before { position: absolute; left: 2px; top: 4px; font-size: 12px; }
    li.bad::before { content: "▲"; color: #cf222e; } li.warn::before { content: "●"; color: #b35900; }
    li.good::before { content: "✓"; color: #1a7f37; font-weight: 700; } li.info::before { content: "i"; color: #6e7781; font-style: italic; font-weight: 700; left: 5px; }
    .meta { color: #57606a; font-size: 12px; margin-bottom: 10px; }
    .actions { display: flex; gap: 8px; align-items: center; }
    button.primary { background: #1f2328; color: #fff; border: 0; border-radius: 8px; padding: 7px 12px; font: inherit; font-weight: 600; cursor: pointer; }
    button.secondary { background: #f6f8fa; color: #1f2328; border: 1px solid #d0d7de; border-radius: 8px; padding: 6px 10px; font: inherit; cursor: pointer; }
    .applied { color: #1a7f37; font-weight: 600; }
    .collapsed .body { display: none; }
  `;

  function ensurePanel() {
    if (panelHost && document.documentElement.contains(panelHost)) return;
    panelHost = document.createElement('div');
    panelHost.id = 'ghost-job-detector';
    panelHost.style.cssText = 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;';
    shadow = panelHost.attachShadow({ mode: 'open' });
    shadow.addEventListener('click', onPanelClick);
    // Attached to <html>, not <body>, so our own updates don't trigger the body observer.
    document.documentElement.appendChild(panelHost);
  }

  function hidePanel() {
    if (panelHost) panelHost.style.display = 'none';
  }

  function render() {
    if (!current) return hidePanel();
    ensurePanel();
    panelHost.style.display = 'block';
    const { job, result } = current;
    const level = result.level || 'unknown';
    const label = { high: 'High ghost risk', medium: 'Some ghost risk', low: 'Low ghost risk', unknown: 'Not enough info', closed: 'Closed' }[level];
    const scoreText = result.score == null ? (level === 'unknown' ? '?' : '—') : result.score;
    const applied = job.status && job.status !== 'seen';

    const metaBits = [`First seen by you ${G.formatDate(job.firstSeen)}`];
    if (job.views > 1) metaBits.push(`viewed ${job.views}×`);

    shadow.innerHTML = `
      <style>${PANEL_CSS}</style>
      <div class="card ${level} ${collapsed ? 'collapsed' : ''}">
        <div class="head" data-act="toggle" title="Ghost Job Detector">
          <div class="score">${scoreText}</div>
          <div class="titles">
            <div class="label">${label}</div>
            <div class="job">${escapeHtml(job.title)} · ${escapeHtml(job.company || 'Unknown company')}</div>
          </div>
          <button class="toggle" data-act="toggle" aria-label="Ghost Job Detector details" aria-expanded="${!collapsed}">${collapsed ? '+' : '–'}</button>
        </div>
        <div class="body">
          <p class="verdict">${escapeHtml(result.verdict)}</p>
          <ul>${result.reasons.map((r) => `<li class="${r.type}">${escapeHtml(r.text)}</li>`).join('')}</ul>
          <div class="meta">${escapeHtml(metaBits.join(' · '))}</div>
          <div class="actions">
            ${applied
              ? `<span class="applied">✓ ${escapeHtml(statusLabel(job.status))}${job.appliedAt ? ` on ${G.formatDate(job.appliedAt)}` : ''}</span>
                 <button class="secondary" data-act="unapply">Undo</button>`
              : `<button class="primary" data-act="apply">I applied</button>`}
          </div>
        </div>
      </div>`;
  }

  function statusLabel(s) {
    return { applied: 'Applied', interviewing: 'Interviewing', offer: 'Offer', rejected: 'Rejected', ghosted: 'Ghosted', withdrawn: 'Withdrawn' }[s] || s;
  }

  async function onPanelClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn || !current) return;
    const act = btn.getAttribute('data-act');
    if (act === 'toggle') {
      collapsed = !collapsed;
      await Store.setSetting('collapsed', collapsed);
      render();
    } else if (act === 'apply') {
      current.job = await Store.updateJob(current.job.key, { status: 'applied', appliedAt: Date.now() });
      render();
    } else if (act === 'unapply') {
      current.job = await Store.updateJob(current.job.key, { status: 'seen', appliedAt: null });
      render();
    }
  }

  // ---------------------------------------------------------------------------
  // Badges on search-result cards
  // ---------------------------------------------------------------------------
  const BADGE_TONES = {
    good: 'background:#dafbe1;color:#116329;',
    neutral: 'background:#eaeef2;color:#424a53;',
    warn: 'background:#fff1d6;color:#8a4600;',
    bad: 'background:#ffebe9;color:#a40e26;',
    applied: 'background:#ddf4ff;color:#0550ae;',
  };

  function shortAge(age) {
    const d = age.days;
    if (d < 1) return 'today';
    if (d < 7) return `${Math.round(d)}d old`;
    if (d < 60) return `${Math.round(d / 7)}w old${age.plus ? '+' : ''}`;
    return `${Math.round(d / 30)}mo old`;
  }

  /** Hide exactly these elements (content.css does it). Others come back, since sites reuse card elements. */
  function hideOnly(els) {
    for (const el of document.querySelectorAll('[data-gjd-hidden]')) if (!els.has(el)) el.removeAttribute('data-gjd-hidden');
    for (const el of els) if (!el.hasAttribute('data-gjd-hidden')) el.setAttribute('data-gjd-hidden', '');
  }

  async function scanCards() {
    const cards = adapter.cards();
    if (!cards.length) return hideOnly(new Set());
    for (const c of cards) {
      const age = G.parseAge(c.ageText);
      if (age) cardAgeCache.set(c.id, age);
    }
    const stored = await Store.getJobs(cards.map((c) => `${SITE}:${c.id}`));

    // The job being viewed keeps its card, so it doesn't vanish while you read it.
    const viewing = adapter.jobId();
    hideOnly(new Set(cards.filter((c) => c.id !== viewing && G.shouldHide(stored[`${SITE}:${c.id}`], settings)).map((c) => c.item)));

    for (const c of cards) {
      const job = stored[`${SITE}:${c.id}`];
      const age = cardAgeCache.get(c.id);
      const parts = [];
      let tone = 'neutral';
      if (age) {
        parts.push(shortAge(age));
        tone = G.ageTone(age, settings.thresholds);
        if (age.reposted) parts.push('reposted');
      }
      const applied = job && job.status && job.status !== 'seen';
      if (applied) {
        parts.unshift(`✓ ${statusLabel(job.status)}`);
        tone = 'applied';
      } else if (job && job.level === 'high') {
        parts.push(`ghost risk ${job.score}`);
        tone = 'bad';
      }

      let badge = c.el.querySelector(':scope > .gjd-badge');
      if (!parts.length) {
        if (badge) badge.remove();
        continue;
      }
      const label = `👻 ${parts.join(' · ')}`;
      if (!badge) {
        badge = document.createElement('div');
        badge.className = 'gjd-badge';
        c.el.appendChild(badge);
      }
      const style = `display:inline-block;align-self:flex-start;width:fit-content;max-width:fit-content;margin:4px 0 6px 12px;padding:2px 8px;border-radius:10px;font:600 11px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;${BADGE_TONES[tone]}`;
      if (badge.textContent !== label) badge.textContent = label;
      if (badge.getAttribute('style') !== style) badge.setAttribute('style', style);
      const opacity = applied ? '0.6' : '';
      if (c.el.style.opacity !== opacity) c.el.style.opacity = opacity;
    }
  }

  // ---------------------------------------------------------------------------
  // Main loop: sites are single-page apps, so watch the DOM and the URL
  // ---------------------------------------------------------------------------
  let lastSig = '';
  let observer = null;
  let timer = null;
  let urlPoll = null;

  async function analyze() {
    await scanCards();
    const ex = adapter.extract();
    if (!ex) {
      current = null;
      lastSig = '';
      return hidePanel();
    }
    if (ex.stale || !ex.title) return; // page still loading; we'll run again on the next DOM change

    const sig = [
      ex.id, ex.title, ex.company, ex.age && ex.age.days, ex.age && ex.age.reposted,
      ex.applicants && ex.applicants.count, ex.closed, ex.description.length > 300,
    ].join('|');
    if (sig === lastSig) return;
    lastSig = sig;

    const recorded = await recordSighting(ex);
    if (sig !== lastSig) return; // a newer job was selected meanwhile
    current = recorded;
    render();
  }

  function shutdown() {
    if (observer) observer.disconnect();
    clearInterval(urlPoll);
    clearTimeout(timer);
  }

  function schedule() {
    if (timer) return; // throttle: LinkedIn mutates the DOM constantly
    timer = setTimeout(() => {
      timer = null;
      analyze().catch((err) => {
        if (String(err && err.message).includes('Extension context invalidated')) shutdown();
        else {
          lastSig = ''; // let the next page change retry
          console.warn('[Ghost Job Detector]', err);
        }
      });
    }, 700);
  }

  /**
   * Rescore the open job from the signals already read. This is not a new sighting: the page may have
   * been open for days, so its "2 days ago" is out of date. updateJob also won't bring back a deleted job.
   */
  async function applySettings() {
    if (current) {
      const { result, fields } = score(current.signals, current.now);
      current.result = result;
      render();
      await Store.updateJob(current.job.key, fields);
    }
    await scanCards();
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (current && changes[`job:${current.job.key}`] && changes[`job:${current.job.key}`].newValue) {
      current.job = changes[`job:${current.job.key}`].newValue;
      render();
    }
    if (changes['setting:preferences']) {
      settings = G.normalizeSettings(changes['setting:preferences'].newValue);
      applySettings().catch((err) => console.warn('[Ghost Job Detector]', err));
    }
    if (Object.keys(changes).some((k) => k.startsWith('job:'))) scanCards().catch(() => {});
  });

  (async () => {
    collapsed = await Store.getSetting('collapsed', false);
    settings = G.normalizeSettings(await Store.getSetting('preferences', null));
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    let lastUrl = location.href;
    urlPoll = setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        lastSig = '';
        schedule();
      }
    }, 500);
    schedule();
  })();
})();
