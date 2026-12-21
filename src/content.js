/*
 * Ghost Job Detector — content script.
 *
 * 1. Reads the job you're viewing (title, company, age, applicants, description).
 * 2. Records the sighting locally so it can spot reposts and reset dates over time.
 * 3. Shows a ghost-risk panel with the reasons behind the score.
 * 4. Adds small age/status badges to job cards in search results.
 *
 * Job sites change their HTML often. Every extractor tries several selectors and
 * falls back to plain-text parsing. If something stops working, open DevTools
 * and update the selector lists in the LinkedIn / Indeed adapters below.
 */
(function () {
  'use strict';

  const G = globalThis.GJD;
  const Store = globalThis.GJDStore;
  const host = location.hostname;
  const SITE = host.includes('linkedin.com') ? 'linkedin' : host.includes('indeed.') ? 'indeed' : null;
  if (!SITE || !G || !Store) return;

  // ---------------------------------------------------------------------------
  // DOM helpers
  // ---------------------------------------------------------------------------
  const textOf = (el) => ((el && (el.innerText || el.textContent)) || '').trim();
  const firstLine = (s) => (s || '').split('\n').map((x) => x.trim()).find(Boolean) || '';

  function firstEl(root, selectors) {
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      if (el && textOf(el)) return el;
    }
    return null;
  }
  const firstText = (root, selectors) => textOf(firstEl(root, selectors));

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  // Ages read from search-result cards, used when the detail view doesn't show one.
  const cardAgeCache = new Map();

  // ---------------------------------------------------------------------------
  // Site adapters
  // ---------------------------------------------------------------------------
  const LinkedIn = {
    jobId() {
      const m = location.pathname.match(/\/jobs\/view\/(?:[^/?]*?-)?(\d{6,})/);
      if (m) return m[1];
      const p = new URLSearchParams(location.search).get('currentJobId');
      return p && /^\d+$/.test(p) ? p : null;
    },

    detailRoot() {
      return firstEl(document, [
        '.jobs-search__job-details--container',
        '.jobs-search__job-details',
        '.job-view-layout',
        '.jobs-details',
        '.scaffold-layout__detail',
        // logged-out ("guest") job pages
        '.top-card-layout',
      ]);
    },

    extract() {
      const id = this.jobId();
      if (!id) return null;
      const onViewPage = /\/jobs\/view\//.test(location.pathname);
      const detail = this.detailRoot();
      const root = detail || (onViewPage ? document.querySelector('main') || document.body : null);
      if (!root) return null;

      // On the split search view, make sure the detail pane has caught up with the selected job.
      const titleLink = root.querySelector('.job-details-jobs-unified-top-card__job-title a, .jobs-unified-top-card__job-title a');
      if (titleLink && titleLink.href && !titleLink.href.includes(id)) return { stale: true };

      let title = firstLine(firstText(root, [
        '.job-details-jobs-unified-top-card__job-title',
        '.jobs-unified-top-card__job-title',
        '.top-card-layout__title',
        '.topcard__title',
        'h1',
      ]));
      let company = firstLine(firstText(root, [
        '.job-details-jobs-unified-top-card__company-name',
        '.jobs-unified-top-card__company-name',
        '.topcard__org-name-link',
        '.top-card-layout__second-subline a',
        'a[href*="/company/"]',
      ]));
      if ((!title || !company) && onViewPage) {
        // Page title is usually "Job Title | Company | LinkedIn"
        const parts = document.title.split(' | ');
        if (parts.length >= 3) {
          title = title || parts[0].trim();
          company = company || parts[1].trim();
        }
      }

      const topText = firstText(root, [
        '.job-details-jobs-unified-top-card__primary-description-container',
        '.job-details-jobs-unified-top-card__tertiary-description-container',
        '.jobs-unified-top-card__primary-description',
        '.job-details-jobs-unified-top-card__container--two-pane',
        '.jobs-unified-top-card',
        '.topcard__flavor-row',
        '.top-card-layout__entity-info',
      ]);
      const headText = `${topText}\n${textOf(root).slice(0, 2500)}`;
      const guestAge = firstText(document, ['.posted-time-ago__text']);
      const description =
        firstText(root, ['#job-details', '.jobs-description__content', '.jobs-description', '.jobs-box__html-content']) ||
        firstText(document, ['.description__text', '.show-more-less-html__markup']) ||
        textOf(root);

      return {
        site: 'linkedin',
        id,
        title,
        company,
        url: `https://www.linkedin.com/jobs/view/${id}/`,
        age: G.parseAge(topText) || G.parseAge(guestAge) || G.parseAge(headText) || cardAgeCache.get(id) || null,
        applicants: G.parseApplicants(headText) || G.parseApplicants(firstText(document, ['.num-applicants__caption'])),
        closed: /no longer accepting applications/i.test(headText),
        description,
        salaryText: `${topText}\n${description}`,
      };
    },

    cards() {
      const seen = new Set();
      const out = [];
      for (const el of document.querySelectorAll('[data-occludable-job-id], [data-job-id], [data-entity-urn*="jobPosting"]')) {
        let id = el.getAttribute('data-occludable-job-id') || el.getAttribute('data-job-id');
        if (!id) {
          const m = (el.getAttribute('data-entity-urn') || '').match(/jobPosting:(\d+)/);
          id = m && m[1];
        }
        if (!id || !/^\d+$/.test(id) || seen.has(id)) continue; // outermost element wins
        // Skip buttons and anything inside the job-detail pane, which can carry the same attributes.
        if (el.tagName === 'BUTTON' || el.closest('.jobs-search__job-details--container, .jobs-details, .job-view-layout')) continue;
        seen.add(id);
        out.push({ el, id, ageText: textOf(el.querySelector('time')) || textOf(el) });
      }
      return out;
    },
  };

  const Indeed = {
    jobId() {
      const p = new URLSearchParams(location.search);
      return p.get('jk') || p.get('vjk') || null;
    },

    extract() {
      const id = this.jobId();
      if (!id) return null;
      const root = firstEl(document, [
        '#jobsearch-ViewjobPaneWrapper',
        '.jobsearch-JobComponent',
        '.jobsearch-ViewJobLayout-jobDisplay',
        '#viewJobSSRRoot',
      ]);
      if (!root) return null;

      const title = firstLine(firstText(root, [
        '[data-testid="jobsearch-JobInfoHeader-title"]',
        'h1',
        'h2.jobsearch-JobInfoHeader-title',
      ])).replace(/\s*-\s*job post$/i, '');
      const company = firstLine(firstText(root, [
        '[data-testid="inlineHeader-companyName"]',
        '[data-company-name="true"]',
        '.jobsearch-CompanyInfoContainer a',
        '.jobsearch-InlineCompanyRating div',
      ]));
      const headText = textOf(root).slice(0, 2500);
      const description = firstText(root, ['#jobDescriptionText']) || textOf(root);

      return {
        site: 'indeed',
        id,
        title,
        company,
        url: `https://${location.hostname}/viewjob?jk=${id}`,
        age: G.parseAge(headText) || cardAgeCache.get(id) || null,
        applicants: null,
        closed: /this job has expired/i.test(headText),
        description,
        salaryText: `${headText}\n${description}`,
      };
    },

    cards() {
      const seen = new Set();
      const out = [];
      for (const node of document.querySelectorAll('[data-jk]')) {
        const id = node.getAttribute('data-jk');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const el = node.closest('li') || node.closest('.job_seen_beacon') || node.closest('.result') || node;
        const dateEl = el.querySelector('[data-testid="myJobsStateDate"], .date');
        out.push({ el, id, ageText: textOf(dateEl) || textOf(el) });
      }
      return out;
    },
  };

  const adapter = SITE === 'linkedin' ? LinkedIn : Indeed;

  // ---------------------------------------------------------------------------
  // Recording + scoring
  // ---------------------------------------------------------------------------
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
      siblings = (await Store.getJobsByFingerprint(fp)).filter((j) => j.key !== key && j.site === ex.site);
    }

    const result = G.scoreJob(
      {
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
      },
      now
    );

    job.score = result.score;
    job.level = result.level;
    await Store.saveJob(job);
    return { job, result };
  }

  // ---------------------------------------------------------------------------
  // Floating panel (in a shadow root so the site's CSS can't break it)
  // ---------------------------------------------------------------------------
  let panelHost = null;
  let shadow = null;
  let collapsed = false;
  let current = null; // { job, result }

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
    const label = { high: 'High ghost risk', medium: 'Some ghost risk', low: 'Low ghost risk', closed: 'Closed' }[level];
    const scoreText = result.score == null ? '—' : result.score;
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
          <button class="toggle" data-act="toggle" aria-label="Collapse">${collapsed ? '+' : '–'}</button>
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

  async function scanCards() {
    const cards = adapter.cards();
    if (!cards.length) return;
    for (const c of cards) {
      const age = G.parseAge(c.ageText);
      if (age) cardAgeCache.set(c.id, age);
    }
    const stored = await Store.getJobs(cards.map((c) => `${SITE}:${c.id}`));

    for (const c of cards) {
      const job = stored[`${SITE}:${c.id}`];
      const age = cardAgeCache.get(c.id);
      const parts = [];
      let tone = 'neutral';
      if (age) {
        parts.push(shortAge(age));
        tone = age.days >= 60 ? 'bad' : age.days >= 30 ? 'warn' : age.days < 14 ? 'good' : 'neutral';
        if (age.reposted) {
          parts.push('reposted');
          if (tone !== 'bad') tone = 'warn';
        }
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
      const style = `display:inline-block;margin:4px 0 6px 12px;padding:2px 8px;border-radius:10px;font:600 11px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;${BADGE_TONES[tone]}`;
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
        else console.warn('[Ghost Job Detector]', err);
      });
    }, 700);
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (current && changes[`job:${current.job.key}`] && changes[`job:${current.job.key}`].newValue) {
      current.job = changes[`job:${current.job.key}`].newValue;
      render();
    }
    if (Object.keys(changes).some((k) => k.startsWith('job:'))) scanCards().catch(() => {});
  });

  (async () => {
    collapsed = await Store.getSetting('collapsed', false);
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
