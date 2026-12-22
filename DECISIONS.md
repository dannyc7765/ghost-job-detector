# Decisions

Choices that aren't obvious from the code, newest version first.

## 0.4.0

- **Synthetic pages are in `test/synthetic/`, not a `fixtures` folder**, because `.gitignore` ignores every folder with that name. They were modelled on the adapters and the existing mocks, not on the private pages, which weren't available.
- **Private saved pages are optional extra tests.** When `fixtures/` is missing nothing is reported as skipped, because the synthetic pages run the same checks.
- **"Hide high-risk jobs" uses only the stored score**, so a job is hidden after it has been opened once. Guessing from a search card would hide jobs on incomplete data. The open job and jobs you applied to are never hidden.
- **Age thresholds are four ascending ages (14, 30, 60, 90 days).** Points per band are fixed. Stored scores aren't recomputed after a change, because the signals behind them aren't stored; opening the job again rescores it, and until then it isn't hidden.
- **"30+ days ago" is never called fresh**, even with a high "fresh" threshold, because it is only a minimum age.
- **"Clear all data" also resets settings**, and the confirmation now says so.
- **A service worker was added** only because opening a page on install needs one. It needs no permission.
- **The zip is made by `git archive`**, so it needs no dependency and can't pick up uncommitted files. The script reads the zip back and checks it against an allowlist.
- **The release workflow runs the browser tests on the unzipped package**, not the source folder, so what is tested is what gets uploaded.
- **Work happened on `release-0.4.0`**, fast-forwarded into `master` before tagging.
