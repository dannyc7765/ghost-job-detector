/*
 * Ghost Job Detector — site adapters.
 *
 * Each adapter reads one job site's page and returns plain data:
 *   jobId()   -> ID of the job being viewed, or null
 *   extract() -> details of that job, { stale: true } while the page is still switching jobs, or null
 *   cards()   -> [{ el, id, ageText }] for the job cards in search results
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
        titleEl =
          main.querySelector('h1') ||
          (pageTitle &&
            [...main.querySelectorAll('*')].find(
              (el) => !el.children.length && el.textContent.trim() === pageTitle && !cardEls.some((c) => c.contains(el))
            ));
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
        const el = ancestorsWithin(button, [about, ...others]).find(cardId);
        const id = el && cardId(el);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ el, id, ageText: linesOf(el).join('\n') });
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

  root.GJDAdapters = { linkedin: LinkedIn, indeed: Indeed, cardAgeCache };
})(globalThis);
