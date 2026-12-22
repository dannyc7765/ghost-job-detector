# Chrome Web Store submission kit

Everything needed to submit at https://chrome.google.com/webstore/devconsole (one-time $5 developer fee).

## Package
Upload `ghost-job-detector-0.4.0.zip` from the [v0.4.0 release](https://github.com/dannyc7765/ghost-job-detector/releases/tag/v0.4.0). To build it yourself, run `npm run package`, which fails if anything but the extension's own files is inside.

## Store listing
**Name:** Ghost Job Detector

**Summary:** comes from `description` in `manifest.json`; it can't be edited in the dashboard.

**Category:** Tools

**Description:**
Tired of applying to jobs that were never going to hire anyone? Ghost Job Detector scores the LinkedIn and Indeed jobs you open for "ghost job" risk and tells you exactly why.

What it checks:
• How long the job has been open
• Posting dates that were reset, and roles relisted under new IDs, since you first saw them
• "Talent pool" wording like "future opportunities" and "not a current opening"
• Listings posted by known job aggregators instead of the employer
• Postings still open after a month with 100+ applicants

Plus a built-in application tracker: mark jobs as applied in one click, get a follow-up reminder after 7 days of silence, track interviews and rejections, and export to CSV.

Make it yours: choose the ages at which a job counts as fresh, aging, old or stale, and hide high-risk jobs from search results once you've opened them.

Private by design: the jobs you view, your application statuses and your settings are saved only in your browser. No account, no servers, no tracking.

Scores are estimates based on public signals, not proof that a job is fake. Works with LinkedIn in English. Not affiliated with LinkedIn or Indeed.

## Privacy tab answers
- **Single purpose:** Help job seekers spot ghost job listings and track their applications.
- **Permission justification, `storage`:** Saves the jobs you've viewed, your application statuses and your settings locally, so the extension can detect reposts, remind you to follow up and use the age thresholds you chose.
- **Host access (linkedin.com, indeed.com via content scripts):** Reads the job page and search results you're viewing to compute ghost-risk scores and posting ages, shows them on the page, and hides high-risk results if the user turns that on.
- **Remote code:** No.
- **Data usage:** tick **Website content** and **Web activity**. Google requires disclosure even when data is only stored on the user's device, so don't leave this blank. Then read and tick the certifications (not sold, not used for unrelated purposes, not used for lending).
- **Privacy policy URL:** https://github.com/dannyc7765/ghost-job-detector/blob/master/PRIVACY.md

## Images
All in `docs/store-images/`, made from the real extension running on made-up jobs (no personal data). `npm run screenshots` regenerates the screenshots.

| Dashboard slot | File |
|---|---|
| Store icon (128x128) | `store-icon-128.png` |
| Screenshots (1280x800) | `screenshot-1` to `screenshot-5`, in order |
| Small promo tile (440x280) | `promo-tile-440x280.png` |
| Marquee, promo video | Leave empty |

## Additional fields
- **Homepage URL:** https://github.com/dannyc7765/ghost-job-detector
- **Support URL:** https://github.com/dannyc7765/ghost-job-detector/issues
