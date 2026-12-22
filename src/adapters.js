/*
 * Ghost Job Detector — site adapters.
 *
 * Each adapter reads one job site's page and returns plain data:
 *   jobId()   -> ID of the job being viewed, or null
 *   extract() -> details of that job, { stale: true } while the page is still switching jobs, or null
 *                ({ site, id, title, company, location, url, age, applicants, closed, offsite, description, salaryText })
 *   cards()   -> [{ el, item, id, ageText }] for the job cards in search results
 *                (el: the block that identifies the job; item: its whole slot in the list)
 *
 * Job sites change their HTML often. If something stops working, this is the file to fix.
 */
(function (root) {
  'use strict';

  const G = root.GJD;

  // ---------------------------------------------------------------------------
  // DOM helpers
  // ---------------------------------------------------------------------------
  const textOf = (el) => ((el && (el.innerText || el.textContent)) || '').trim();
  const firstLine = (s) => (s || '').split('\n').map((x) => x.trim()).find(Boolean) || '';

  /** The separate pieces of text in el, in order, skipping code and our own badges. */
  function linesOf(el) {
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const s = n.data.replace(/\s+/g, ' ').trim();
      if (s && !n.parentElement.closest('script, style, noscript, .gjd-badge')) out.push(s);
    }
    return out;
  }

  function firstEl(root, selectors) {
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      if (el && textOf(el)) return el;
    }
    return null;
  }
  const firstText = (root, selectors) => textOf(firstEl(root, selectors));

  // Ages read from search-result cards, used when the detail view doesn't show one.
  const cardAgeCache = new Map();

  // ---------------------------------------------------------------------------
  // Site adapters
  // ---------------------------------------------------------------------------
  // LinkedIn's class names are generated and change between releases, so nothing here uses them.
  // Anchors: job IDs in links, "Dismiss <title> job" buttons, the "About the job" heading, visible text.
  const DISMISS_JOB = 'button[aria-label^="Dismiss "][aria-label$=" job"]';
  const CARD_SLOT = 'li, [role="listitem"], [role="button"], [componentkey^="job-card"]';
  const JOB_LINK = 'a[href*="/jobs/view/"], a[href*="currentJobId="]';

  function idFromUrl(url) {
    const m = String(url || '').match(/\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})|[?&]currentJobId=(\d{6,})/);
    return m ? m[1] || m[2] : null;
  }

  /** The job ID an element carries: from a job link inside it, else from its own card key. */
  function cardId(el) {
    for (const a of el.querySelectorAll(JOB_LINK)) {
      const id = idFromUrl(a.getAttribute('href'));
      if (id) return id;
    }
    // Search cards may have no link at all, only componentkey="job-card-component-ref-<id>".
    const m = (el.getAttribute('componentkey') || '').match(/^job-card\D*(\d{6,})$/);
    return m ? m[1] : null;
  }

  const aboutHeading = () =>
    [...document.querySelectorAll('h1, h2, h3')].find((h) => /^about the job$/i.test(h.textContent.trim())) || null;

  /** Ancestors of el, nearest first, stopping before any that contain one of the `outside` elements. */
  function ancestorsWithin(el, outside) {
    const out = [];
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      if (outside.some((o) => o && n.contains(o))) break;
      out.push(n);
    }
    return out;
  }

  /** First truthy fn(ancestor). */
  function nearest(ancestors, fn) {
    for (const n of ancestors) {
      const found = fn(n);
      if (found) return found;
    }
    return null;
  }

  /** LinkedIn shows "Location · 3 weeks ago · 40 applicants": the location is the text just before the age. */
  function locationBeforeAge(lines, exclude) {
    const pieces = lines.flatMap((l) => l.split('·')).map((l) => l.trim()).filter(Boolean);
    const i = pieces.findIndex((l) => G.parseAge(l));
    const loc = i > 0 ? pieces[i - 1] : null;
    return loc && !exclude.includes(loc) ? loc : null;
  }

  const LinkedIn = {
    jobId() {
      return idFromUrl(location.href);
    },

    extract() {
      const id = this.jobId();
      if (!id) return null;
      const onViewPage = /\/jobs\/view\//.test(location.pathname);
      const cardEls = this.cards().map((c) => c.el);
      const about = aboutHeading();

      // The job's title in the detail pane links to the job itself.
      const links = [...document.querySelectorAll('a[href*="/jobs/view/"]')].filter(
        (a) => linesOf(a).length && !cardEls.some((el) => el.contains(a))
      );
      let titleEl = links.find((a) => idFromUrl(a.getAttribute('href')) === id);
      // On the split search view, the pane can lag behind the selected job.
      if (!titleEl && !onViewPage) return links.length ? { stale: true } : null;

      // Page title is usually "Job Title | Company | LinkedIn", sometimes with a "(3) " notification count.
      const page = document.title.replace(/^\(\d+\+?\)\s*/, '').split(' | ');
      const pageTitle = page.length >= 3 ? page[0].trim() : '';
      if (!titleEl) {
        const main = document.querySelector('main') || document.body;
        // On a standalone job page the title is plain text, sometimes with a badge icon inside the
        // same element, so compare visible text and keep the innermost match.
        titleEl =
          main.querySelector('h1') ||
          (pageTitle &&
            [...main.querySelectorAll('*')]
              .filter((el) => el.textContent.trim() === pageTitle && !cardEls.some((c) => c.contains(el)))
              .find((el, _, all) => !all.some((other) => other !== el && el.contains(other))));
      }
      if (!titleEl) return null;
      const title = linesOf(titleEl)[0] || '';

      // Everything around the title, up to the description or the search results. Taking the match
      // nearest the title avoids ages and companies that belong to something else on the page.
      const around = ancestorsWithin(titleEl, [about, ...cardEls]);
      const company =
        nearest(around, (n) => {
          for (const a of n.querySelectorAll('a[href*="/company/"]')) if (linesOf(a).length) return linesOf(a)[0];
          return null;
        }) || (pageTitle === title && page[1].trim()) || '';
      const age = nearest(around, (n) => G.parseAge(linesOf(n).join('\n')));
      const applicants = nearest(around, (n) => G.parseApplicants(linesOf(n).join('\n')));
      const location_ = nearest(around, (n) => locationBeforeAge(linesOf(n), [title, company]));
      const topText = around.length ? linesOf(around[around.length - 1]).join('\n').slice(0, 2500) : '';

      // The description is the first block around its heading that holds more than the heading.
      const aboutBlocks = about ? ancestorsWithin(about, [titleEl]) : [];
      const descriptionEl =
        aboutBlocks.find((n) => n.textContent.length > 200) ||
        aboutBlocks[aboutBlocks.length - 1] ||
        around[around.length - 1];
      const description = textOf(descriptionEl);

      return {
        site: 'linkedin',
        id,
        title,
        company,
        location: location_ || null,
        url: `https://www.linkedin.com/jobs/view/${id}/`,
        age: age || cardAgeCache.get(id) || null,
        applicants,
        closed: /no longer accepting applications/i.test(topText),
        offsite: /responses managed off linkedin/i.test(topText),
        description,
        salaryText: `${topText}\n${description}`,
      };
    },

    cards() {
      const seen = new Set();
      const out = [];
      const about = aboutHeading();
      const buttons = [...document.querySelectorAll(DISMISS_JOB)];
      for (const button of buttons) {
        // The card is the smallest block around the button that identifies a job, without
        // reaching into another card or the detail pane.
        const others = buttons.filter((b) => b !== button);
        const around = ancestorsWithin(button, [about, ...others]);
        const el = around.find(cardId);
        const id = el && cardId(el);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const item = around.filter((n) => n.contains(el) && n.matches(CARD_SLOT)).pop() || el;
        out.push({ el, item, id, ageText: linesOf(el).join('\n') });
      }
      return out;
    },
  };

  // Indeed doesn't display posting ages, but its pages carry them in inline data, keyed by job ID.
  const indeedAges = new Map(); // job ID -> "19 days ago"
  const readScripts = new WeakSet();

  function readIndeedAges() {
    for (const script of document.querySelectorAll('script:not([src])')) {
      if (readScripts.has(script)) continue;
      readScripts.add(script);
      const s = script.textContent;
      // The job being viewed: "jobKey":"<id>", ... "jobMetadataFooterModel":{ ... "age":"30+ days ago"
      for (const m of s.matchAll(/"jobKey":"([0-9a-f]{16})"[^{}]{0,300}"jobMetadataFooterModel":\{[^{}]{0,300}?"age":"([^"]{1,40})"/g)) {
        indeedAges.set(m[1], m[2]);
      }
      // Search results: each result has "formattedRelativeTime", then its own "jobkey".
      let age = null;
      for (const m of s.matchAll(/"(formattedRelativeTime|jobkey)":"([^"]{1,40})"/g)) {
        if (m[1] === 'formattedRelativeTime') age = m[2];
        else if (age) {
          indeedAges.set(m[2], age);
          age = null;
        }
      }
    }
  }

  const indeedAge = (id) => {
    readIndeedAges();
    return G.parseAge(indeedAges.get(id));
  };

  const byTestId = (root, id) => root.querySelector(`[data-testid="${id}"]`);

  const Indeed = {
    jobId() {
      const p = new URLSearchParams(location.search);
      return p.get('jk') || p.get('vjk') || null;
    },

    extract() {
      const id = this.jobId();
      if (!id) return null;
      const titleEl = byTestId(document, 'vj-job-title') || byTestId(document, 'jobsearch-JobInfoHeader-title');
      const root =
        (titleEl && (titleEl.closest('[data-testid="viewjob-main-content"]') || titleEl.closest('main'))) ||
        firstEl(document, ['#jobsearch-ViewjobPaneWrapper', '.jobsearch-JobComponent', '#viewJobSSRRoot']);
      if (!root) return null;
      const title = firstLine(textOf(titleEl || root.querySelector('h1'))).replace(/\s*-\s*job post$/i, '');

      // In split view the pane can lag behind the selected card. Don't file one job under another's ID.
      const card = [...document.querySelectorAll('[data-jk]')].find((el) => el.getAttribute('data-jk') === id);
      const cardTitle = card && G.normalizeTitle(linesOf(card).join(' '));
      const paneTitle = G.normalizeTitle(title);
      if (cardTitle && paneTitle && !cardTitle.includes(paneTitle) && !paneTitle.includes(cardTitle)) return { stale: true };

      // "Company · 4.1 | City, ST | Remote"
      const meta = byTestId(root, 'company-info-metadata');
      const metaLines = meta ? linesOf(meta).filter((l) => !/^[·•\d.\s]+$/.test(l)) : [];
      const company =
        firstLine(firstText(root, ['[data-testid="vj-company-name"]', '[data-testid="inlineHeader-companyName"]', '[data-company-name="true"]'])) ||
        metaLines[0] ||
        '';
      const place = metaLines.find((l) => l !== company) || null;

      const heading = byTestId(root, 'vj-job-description-heading');
      const descriptionEl =
        (heading && ancestorsWithin(heading, [titleEl]).find((n) => n.textContent.length > 200)) ||
        root.querySelector('#jobDescriptionText');
      const description = textOf(descriptionEl) || textOf(root);
      const header = byTestId(root, 'desktop-job-header');
      const headText = header ? linesOf(header).join('\n') : textOf(root).slice(0, 2500);

      return {
        site: 'indeed',
        id,
        title,
        company,
        location: place,
        url: `https://${location.hostname}/viewjob?jk=${id}`,
        age: indeedAge(id) || (header ? null : G.parseAge(headText)) || cardAgeCache.get(id) || null,
        applicants: null,
        closed: /this job has expired/i.test(linesOf(root).join('\n').slice(0, 2500)),
        offsite: false,
        description,
        salaryText: `${headText}\n${description}`,
      };
    },

    cards() {
      const seen = new Set();
      const out = [];
      readIndeedAges();
      for (const node of document.querySelectorAll('[data-jk]')) {
        const id = node.getAttribute('data-jk');
        if (!id || seen.has(id) || node.closest('[aria-hidden="true"]')) continue; // only cards the user can see
        seen.add(id);
        const el = node.closest('.job_seen_beacon') || node.closest('li') || node;
        const dateEl = el.querySelector('[data-testid="myJobsStateDate"], .date');
        out.push({ el, item: el.closest('li') || el, id, ageText: indeedAges.get(id) || textOf(dateEl) });
      }
      return out;
    },
  };

  root.GJDAdapters = { linkedin: LinkedIn, indeed: Indeed, cardAgeCache };
})(globalThis);
