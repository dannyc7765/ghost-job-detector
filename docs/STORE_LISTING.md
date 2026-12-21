# Chrome Web Store submission kit

Everything needed to submit at https://chrome.google.com/webstore/devconsole (one-time $5 developer fee).

## Package
Zip the extension **without** dev files. From the project folder (PowerShell):
```powershell
Compress-Archive -Path manifest.json, src, popup, icons -DestinationPath ghost-job-detector-0.3.0.zip -Force
```
Do not include `node_modules`, `fixtures`, `test`, `e2e` or `docs`.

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

Private by design: the jobs you view and your application statuses are saved only in your browser. No account, no servers, no tracking.

Scores are estimates based on public signals, not proof that a job is fake. Works with LinkedIn in English. Not affiliated with LinkedIn or Indeed.

## Privacy tab answers
- **Single purpose:** Help job seekers spot ghost job listings and track their applications.
- **Permission justification, `storage`:** Saves the jobs you've viewed and your application statuses locally, so the extension can detect reposts and remind you to follow up.
- **Host access (linkedin.com, indeed.com via content scripts):** Reads the job page you're viewing to compute its ghost-risk score.
- **Remote code:** No.
- **Data usage:** tick **Website content** and **Web activity**. Google requires disclosure even when data is only stored on the user's device, so don't leave this blank. Then read and tick the certifications (not sold, not used for unrelated purposes, not used for lending).
- **Privacy policy URL:** https://github.com/dannyc7765/ghost-job-detector/blob/master/PRIVACY.md

## Images
All in `docs/store-images/`, made from the real extension running on made-up jobs (no personal data).

| Dashboard slot | File |
|---|---|
| Store icon (128x128) | `store-icon-128.png` |
| Screenshots (1280x800) | `screenshot-1` to `screenshot-4`, in order |
| Small promo tile (440x280) | `promo-tile-440x280.png` |
| Marquee, promo video | Leave empty |

## Additional fields
- **Homepage URL:** https://github.com/dannyc7765/ghost-job-detector
- **Support URL:** https://github.com/dannyc7765/ghost-job-detector/issues
