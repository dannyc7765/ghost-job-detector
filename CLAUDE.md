# Ghost Job Detector

Chrome extension (Manifest V3) that scores LinkedIn and Indeed listings for ghost-job risk and tracks applications. All data stays in the browser.

## Rules

- **All scoring logic stays in `src/core.js` as pure functions, with tests.** No DOM, no `chrome.*`, no storage. Any new or changed rule needs a test in `test/core.test.js`.
- **`npm test` must pass before any commit.**
- **No build step and no runtime dependencies.** Chrome loads these files as they are. Don't add a bundler, a transpiler or TypeScript. The only npm packages are dev dependencies, `jsdom` (adapter tests) and `@playwright/test` (browser tests); extension code must never import them.
- **Never commit `fixtures/`.** It holds pages saved from a logged-in account. Don't copy its contents into tests or docs either.

## Commands

- `npm install`: once, to get `jsdom` for the tests.
- `npm test`: runs `node --test`. The made-up pages in `test/synthetic/` always run; saved pages in `fixtures/` get the same checks when present.
- `npm run test:e2e`: Playwright tests in `e2e/`, on the made-up pages in `test/`. Run `npx playwright install chromium` once first.
- `npm run package`: builds the store zip from the last commit and checks its contents and version. A `v*` tag makes a GitHub release with it.
- `npm run screenshots`: regenerates the store images from `scripts/job-board.html`.
- To run it: `chrome://extensions` → Developer mode → Load unpacked → this folder. After an edit, reload the extension card and refresh the job page.

## Architecture

| Path | Role |
|---|---|
| `src/core.js` | Pure logic: text parsing, job fingerprinting, timeline, scoring. Exposes `globalThis.GJD`, and `module.exports` for the tests. |
| `src/store.js` | Storage: wrapper over `chrome.storage.local`. Exposes `globalThis.GJDStore`. |
| `src/adapters.js` | Site adapters (`linkedin`, `indeed`): read a page's DOM and return plain data. Exposes `globalThis.GJDAdapters`. |
| `src/content.js` | Records sightings and draws the on-page UI: risk panel and search-card badges. |
| `src/background.js` | Service worker. Opens the welcome page on install, nothing else. |
| `src/content.css` | Hides the search results that `content.js` marks. |
| `popup/` | Tracker (application statuses, follow-up queue, stats, CSV export), settings page, welcome page. |

Flow on a job page: adapter `extract()` → `recordSighting()` loads history through `GJDStore` → `GJD.computeTimeline()` and `GJD.scoreJob()` → save the job → render the panel.

## Conventions

- Files are classic scripts, not ES modules: each is an IIFE that shares code through `globalThis`. Load order matters and is set in `manifest.json` (`core.js`, `store.js`, `adapters.js`, `content.js`) and `popup/popup.html` (`core.js`, `store.js`, `popup.js`).
- New `core.js` functions must be added to its `api` object to be visible elsewhere.
- Pass the current time into core functions as `now`, so tests are deterministic.
- Every scoring rule goes through `add(points, type, text)` in `scoreJob`, so each point has a reason the user can read.
- Read and write storage through `GJDStore`, not `chrome.storage` directly. Keys are `job:<site>:<id>`, `fp:<fingerprint>`, `co:<company>` and `setting:<name>`. Read `setting:preferences` through `GJD.normalizeSettings`. Save sightings with `saveSighting`, which keeps status changes made meanwhile. Users have existing data, so keep changes to the job record backward compatible.
- Anything that reads a site's HTML belongs in `src/adapters.js`, with a test in `test/adapters.test.js`.
- The LinkedIn adapter must not use class names, which are generated and unstable. Anchor on job links, `aria-label`s, headings and visible text. `test/linkedin-mock.html` is a made-up page with the same structure.
- The Indeed adapter gets posting ages from inline page data, matched by job ID, because Indeed doesn't display them. `test/indeed-mock.html` has the same structure.
- When the age is unknown, say so. Never let missing data lower the risk.
- Escape page-derived text before putting it in `innerHTML` (`escapeHtml` in `content.js`, `esc` in `popup.js`).
