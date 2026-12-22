# Decisions

Choices that aren't obvious from the code, newest version first.

## 0.4.0

- **Synthetic pages are in `test/synthetic/`, not a `fixtures` folder**, because `.gitignore` ignores every folder with that name. They were modelled on the adapters and the existing mocks, not on the private pages, which weren't available.
- **Private saved pages are optional extra tests.** When `fixtures/` is missing nothing is reported as skipped, because the synthetic pages run the same checks.
