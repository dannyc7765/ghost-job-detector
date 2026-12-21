# Chrome Web Store submission kit

Everything needed to submit at https://chrome.google.com/webstore/devconsole (one-time $5 developer fee).

## Package
Zip the extension **without** dev files. From the project folder (PowerShell):
```powershell
Compress-Archive -Path manifest.json, src, popup, icons -DestinationPath ghost-job-detector-0.2.0.zip -Force
```
Do not include `node_modules`, `fixtures`, `test` or `docs`.

## Store listing
**Name:** Ghost Job Detector

**Summary (≤132 chars):**
Flags stale, reposted and fake job listings on LinkedIn and Indeed, explains why, and tracks your applications.

**Category:** Productivity

**Description:**
Tired of applying to jobs that were never going to hire anyone? Ghost Job Detector scores every LinkedIn and Indeed listing for "ghost job" risk and tells you exactly why.

What it checks:
• How long the job has really been open, even when the site resets the date
• Jobs relisted again and again under new listing IDs
• "Talent pool" wording like "future opportunities" and "not a current opening"
• Listings posted by job aggregators instead of the employer
• Old postings with hundreds of applicants that never move

Plus a built-in application tracker: mark jobs as applied in one click, get a follow-up reminder after 7 days of silence, track interviews and rejections, and export to CSV.

Private by design: everything stays in your browser. No account, no servers, no tracking.

## Privacy tab answers
- **Single purpose:** Help job seekers spot ghost job listings and track their applications.
- **Permission justification, `storage`:** Saves the jobs you've viewed and your application statuses locally, so the extension can detect reposts and remind you to follow up.
- **Host access (linkedin.com, indeed.com via content scripts):** Reads the job page you're viewing to compute its ghost-risk score.
- **Remote code:** No.
- **Data collection:** None. Certify that no user data is collected or transmitted.
- **Privacy policy URL:** link to `PRIVACY.md` on GitHub once the repo is public.

## Images
| Asset | Size | What to show |
|---|---|---|
| Store icon | 128×128 | `icons/icon128.png` (done) |
| Screenshot 1 (required) | 1280×800 | Panel on a high-risk job with its reasons |
| Screenshot 2 | 1280×800 | Panel on a low-risk, fresh job |
| Screenshot 3 | 1280×800 | Search results with badges |
| Screenshot 4 | 1280×800 | Popup tracker with the follow-up tab |
| Small promo tile (optional) | 440×280 | Icon + "Spot ghost jobs before you apply" |

**Screenshot privacy:** hide your name, photo, connections and notification counts before capturing (crop, or blur in an editor).
