# CI/CD

## Continuous integration

`.github/workflows/ci.yml` runs for pull requests targeting `main` on code changes only (`opened`, `reopened`, `synchronize` — editing the pull request title or description does not re-trigger CI) and pushes to `main`. It installs the lockfile dependencies with `npm ci`, runs ESLint, unit tests and a production build on Node.js 22, validates the mandatory Documentation and Sync checklist on pull requests, enforces per-file business logic coverage (80%), the strict CRAP metric threshold (score <= 10) via `scripts/check-crap-score.mjs`, and code duplication detection via `jscpd` (0 clones, <= 1%), then runs the Playwright E2E happy paths in Chromium. Dependabot and Renovate dependency-update PRs skip the human-authored checklist; all required CI checks still run. GitHub Actions cancels an older run for the same branch when a newer commit arrives. The workflow has read-only repository permissions and needs no secrets. The required checks are `Documentation and Sync`, `Coverage (80%)`, and `E2E (Playwright)`.

The public repository is configured to allow rebase merges only. The `main` branch requires the `Coverage (80%)` and `E2E (Playwright)` checks, and auto-merge is enabled in repository settings. Select rebase when enabling auto-merge on a pull request.

## Definition of Done

Work on any issue, feature, or bug fix is complete only when:
- The implementation is done.
- Automated tests supporting the development pass (per-file business logic coverage >= 80%, CRAP <= 10, 0 clones, and Playwright E2E where appropriate).
- Code is committed with Conventional Commits and pushed to a pull request.
- The pull request is linked to a GitHub issue (`Closes #<issue>`).
- Branch conflicts are resolved, if any (rebased onto latest `origin/main`).
- CodeRabbit comments are resolved, if any (with resolvable review threads marked resolved).
- Auto-merge is enabled (rebase merge) after reviews and status checks pass, and the pull request is auto-merged into main.

## Continuous deployment

Use the hosting provider's Git integration to deploy from `main` and create preview deployments for pull requests. This keeps deploy credentials out of GitHub Actions and avoids paid runner/deployment automation. Connect the repository in the provider dashboard, select the repository root, and configure any production environment variables there. Do not commit `.env` files or credentials.

The build uses `VERCEL_DEPLOYMENT_ID` when available. To override this or configure another host, set `NEXT_DEPLOYMENT_ID` as a unique value for each deployment during the build (for example, the hosting provider's immutable deployment identifier). All replicas serving the same build must share that value and its matching build artifacts. Next.js uses it to detect client navigation across deployments; if an already-open tab invokes an action ID from an older build, the publishing-mode control also offers a manual reload and never retries the mutation. If the host cannot provide a stable per-build identifier, this navigation protection remains inactive, while the explicit reload recovery still applies.

Before enabling a free hosting plan, confirm that its current terms allow the intended use for association accounts. If not, select a plan/provider whose terms fit. No deploy integration is enabled by this repository workflow itself.

## RSI plan

1. Research the existing Next.js scripts, lockfile, branch and GitHub Actions requirements.
2. Keep CI on lockfile installation, lint, production build, and mocked/demo E2E; use Git-native hosting integration for deployments.
3. Validate locally, update this document and [testing.md](testing.md), then synchronize the branch with `origin/main` before opening the pull request.
