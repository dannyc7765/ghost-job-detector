# 👻 Ghost Job Detector

A Chrome extension that flags **ghost jobs**: stale, endlessly reposted or "talent pool" listings that were never going to hire anyone. It also tracks your applications and tells you when to follow up and when to move on.

Works on **LinkedIn** and **Indeed**. Everything is stored locally in your browser and nothing is sent anywhere.

## What it does

**On a job page:** a panel scores the listing from 0 to 100 for ghost risk and lists *every* reason behind the score. It's never a black box.

| Signal | Why it matters |
|---|---|
| Posting age (30 / 60 / 90+ days) | Most real roles fill or close within 6–8 weeks |
| "Reposted" label | Relisted instead of filled, or bumped to stay at the top of search |
| **Posting date reset** (needs history) | You saw it as "1 month ago" before and now it says "2 days ago". It was refreshed to look new |
| **Same role under new listing IDs** (needs history) | Same company and same normalized title showing up again and again is the classic ghost pattern |
| Talent-pool language | "talent community", "future opportunities", "not a current opening", "keep your resume on file"… |
| 100+ applicants and still open after a month | Real roles with that much interest usually move |
| Pay range listed / missing | Weak signal, but transparent postings skew real |
| Few applicants, fresh posting | Good sign: early applications actually get read |

The two "needs history" signals are what job sites can't show you. The extension remembers every listing you open, so **it gets smarter the more you search.**

**In search results:** each job card gets a badge like `👻 3mo old · reposted`, `👻 ✓ Applied`, or `👻 ghost risk 85`. Jobs you've already applied to are dimmed.

**In the toolbar popup:**
- Application tracker with a status per job (applied → interviewing → offer / rejected / ghosted)
- **Follow-up queue:** applications with no reply after 7 days, plus a nudge to mark them ghosted after 21
- Stats: applications, this week, % heard back, ghosts flagged
- CSV export

## Install (2 minutes)

1. Unzip this folder somewhere permanent (Chrome loads it from that location).
2. Go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `ghost-job-detector` folder (the one containing `manifest.json`).
4. Pin it from the puzzle-piece menu, then open any job on LinkedIn or Indeed.

After editing code, click the ↻ reload button on the extension card and refresh the job site.

## Project structure

```
manifest.json        Chrome extension config (Manifest V3, only the "storage" permission)
src/core.js          Pure logic: parsing, fingerprinting, timeline, scoring (no DOM, fully tested)
src/store.js         chrome.storage.local wrapper
src/adapters.js      Site adapters: read LinkedIn and Indeed pages
src/content.js       Panel UI, search-card badges
popup/               Toolbar popup: tracker, follow-ups, export
test/                Tests (Node's built-in test runner, plus jsdom for the adapters)
```

Design choice worth talking about in interviews: **all decision logic lives in `core.js` as pure functions**, so it's testable without a browser. The fragile part (reading a site's HTML) is isolated in small adapters in `adapters.js`. The LinkedIn one ignores class names and anchors on job links, accessibility labels and visible text.

## Tests

```bash
npm install   # first time only: gets jsdom, used only by the tests
npm test
```

The extension itself has no dependencies. The tests need a Node version that jsdom supports (^20.19.0 || ^22.13.0 || >=24.0.0).

## Known limitations

- **Job sites change their HTML constantly.** The LinkedIn adapter is tested against a saved search page and the Indeed one against a small mock, not against the live sites. If the panel shows "Couldn't read the posting age" or a wrong title, open DevTools on the job page, find the element, and update `src/adapters.js`. The LinkedIn adapter relies on English page text. This is expected maintenance, and a good story for an interview.
- Scores are **heuristics**, not proof. A high score means "be skeptical", not "this is definitely fake".
- Repost detection only knows about listings *you* have opened.

## Roadmap (good next steps)

- [ ] **Career-site cross-check:** look for the same role on the company's own careers page (Greenhouse, Lever and Workday have public endpoints). Listed on LinkedIn but missing from the company site is the strongest ghost signal there is.
- [ ] Glassdoor and Wellfound adapters
- [ ] Settings page: adjust thresholds, hide high-risk jobs from search results
- [ ] Optional sync across devices (`chrome.storage.sync` for the tracker)
- [ ] Publish to the Chrome Web Store

## License

MIT
