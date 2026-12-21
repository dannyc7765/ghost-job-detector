# 👻 Ghost Job Detector

[![Tests](https://github.com/dannyc7765/ghost-job-detector/actions/workflows/test.yml/badge.svg)](https://github.com/dannyc7765/ghost-job-detector/actions/workflows/test.yml)

**Stop wasting applications on jobs that don't exist.**

A Chrome extension that flags ghost jobs on LinkedIn and Indeed: stale, repeatedly reposted, aggregator-posted or "talent pool" listings that may never lead to a hire. It explains every score, remembers what you've seen so it can catch tricks the job sites hide, and tracks your applications so you know when to follow up and when to move on.

Everything stays in your browser. No account, no server, no tracking.

<p align="center"><img src="docs/panel.png" alt="Ghost Job Detector panel flagging a 3-month-old reposted listing" width="720"></p>

## Why

Hiring platform Greenhouse [estimated that 18–22% of the jobs posted on it in 2024 were ghost jobs](https://www.entrepreneur.com/business-news/ghost-job-listings-on-the-rise-how-to-spot-avoid-experts/485494). Job sites rarely tell you which ones. This extension points out warning signs you can check yourself.

## What it checks

Every point in the 0–100 score comes with a plain-English reason in the panel.

| Signal | Effect | Why it matters |
|---|---|---|
| Posting age 30 / 60 / 90+ days | ▲ risk | The longer a role stays open, the likelier it is stale |
| "Reposted" label | ▲ risk | Relisted instead of filled, or bumped to stay at the top of search |
| **Posting date reset** *(needs your history)* | ▲ risk | It said "1 month ago" last time and "2 days ago" now: it was refreshed to look new |
| **Same role under new listing IDs** *(needs your history)* | ▲ risk | The same job at the same company and place, relisted within 120 days |
| Talent-pool language | ▲ risk | "not a current opening", "building a pipeline"… One boilerplate line, such as "join our talent community", counts for less |
| Posted by a job aggregator | ▲ risk | Sites like RecruiterForge or "Jobs via Dice" repost other employers' jobs; apply at the source |
| 100+ applicants and still open after a month | ▲ risk | Real roles with that much interest usually move |
| No pay range | small ▲ | Weak signal, but transparent postings skew real |
| Fresh posting, few applicants, pay listed | ▼ risk | Applying early usually helps |
| Similar titles at the same company | note | Could be several real openings, or one role listed twice |
| Responses managed off LinkedIn | note | Apply on the company's own site |

The *history* signals are the ones job sites can't show you. The extension remembers every listing you open, so **it gets smarter the more you search.**

If the posting date can't be found, the panel says there isn't enough information instead of guessing.

**In search results**, each card gets a badge such as `👻 3mo old · reposted` or `👻 ✓ Applied`, and jobs you've applied to are dimmed.

**In the toolbar popup:** an application tracker (applied → interviewing → offer / rejected / ghosted), a follow-up queue for applications with no reply after 7 days (and a nudge to mark them ghosted after 21), stats, and CSV export.

## Install

1. Download or clone this repo and keep the folder somewhere permanent.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder that contains `manifest.json`.
4. Open any job on LinkedIn or Indeed.

## How it works

```
manifest.json     Manifest V3; the only permission is "storage"
src/core.js       Pure logic: parsing, fingerprinting, timeline, scoring. No DOM, fully unit-tested
src/adapters.js   Reads LinkedIn and Indeed pages into plain data
src/store.js      chrome.storage.local wrapper (all data stays on the device)
src/content.js    Ties it together: records sightings, renders the panel and badges
popup/            Application tracker, follow-up queue, CSV export
test/             Unit tests, plus jsdom tests that run the adapters against realistic page structure
e2e/              Playwright tests: the real extension in a real Chromium
```

**Engineering decisions**

- **Decision logic is separate from page reading.** Everything that decides *what a signal means* lives in `core.js` as pure functions, so it's tested without a browser. The fragile part, reading a site's HTML, is isolated in `adapters.js`.
- **No dependence on LinkedIn's class names.** In late 2026 LinkedIn shipped a UI with generated class names that change between releases, which broke the first version. The adapter was rewritten to anchor on things that change less often: job IDs in links, accessibility labels such as "Dismiss *title* job", section headings and visible text. A test runs it against a real saved LinkedIn page.
- **Detecting a reset date without false alarms.** Sites show coarse ages ("1 month ago"). The extension stores an estimated original post date and only flags a reset when the gap exceeds the coarsest unit involved, so rounding alone shouldn't trigger it. Unit tests cover both cases.
- **Finding the date Indeed doesn't show.** Indeed's pages display no posting date, but they carry one in inline data. The adapter reads it by job ID, so one job's age is never shown on another.
- **Explainable scoring.** Every point has a reason, and good signals subtract points, so users can disagree with the score and see exactly why.
- **Private by design.** No network requests, no analytics, no remote code.

## Development

```bash
npm install                       # dev only: jsdom and Playwright
npm test                          # unit and adapter tests
npx playwright install chromium   # once
npm run test:e2e                  # browser tests
```

After changing code, click ↻ on the extension card at `chrome://extensions` and refresh the job site.

Real saved pages go in `fixtures/` (git-ignored, because they contain your logged-in data). Tests that need them are skipped when they're missing.

## Limitations

- Job sites change their HTML. When something stops being read, the fix goes in `src/adapters.js`, and the tests show which field broke. The LinkedIn adapter relies on English page text.
- Scores are heuristics, not proof. The weights are my judgment and haven't been validated against hiring outcomes. High means "be skeptical", not "definitely fake".
- LinkedIn's [rules](https://www.linkedin.com/help/linkedin/answer/a1341387) restrict extensions that read or change its pages, and using one can put an account at risk. This one sends nothing and automates nothing, but use it at your own risk. Not affiliated with LinkedIn or Indeed.
- History signals only know about listings *you* have opened.

## Roadmap

- [ ] Company careers-site cross-check for employers on Greenhouse, Lever and Ashby (public job board APIs). Workday and custom career sites are harder.
- [ ] Settings: adjust thresholds, hide high-risk jobs from results
- [ ] Glassdoor and Wellfound support

## License

MIT
