# Engineering operating model

These rules apply to contributors and agents throughout the repository.

1. **Turn each finding into a guardrail.** For every defect, failed CI run, regression or review catch, identify the cause and add a lasting check for the class of failure in the same PR. Prefer an invariant, shared helper, stricter API or type boundary, or a lint rule. Reproduce the failure before the fix when practical. Record the failing case and the passing result. Never weaken, skip or quarantine a check to get a green run. For upstream failures, record the evidence and add a deterministic local check or bounded recovery where possible.
2. **Prove the change automatically.** Use Node 24, `npm ci` and `npm run check` before a PR. Run the relevant unit, integration, end-to-end and packaging checks on the exact candidate. Run `npm run check:artifact` after packaging. Test negative paths with synthetic fixtures. For storage changes, verify schema and migration parity, rollback, and cross-room or tenant isolation, including requests that must be denied. Keep optional services off by default in tests. Keep existing browser and runtime jobs.
3. **Reuse proven tools first.** Search the current stack and maintained open source before writing infrastructure. Verify the package, exact version and license. Use MIT, BSD, Apache-2.0 or ISC additions. Record the license and why the choice is preferable to custom code. Lock dependencies. Keep policy specific to this site small and testable.
4. **Respect the boundary.** Work independently on reversible repository changes, local branches, testing, CI fixes and reviewable pull requests. Ask before irreversible or external actions, including messages, spending, deleting production data, DNS or live credential changes, destructive Git operations, merging or releasing without explicit authorization. Keep credentials and environment files out of Git. Never send real outreach from tests. Target `develop` for development PRs. Keep hosting and production separate.
5. **Leave receipts.** Every PR summary and completed handoff must give the full tested commit SHA, exact commands, test outcomes and CI run links or status. Record database and migration parity results or why they do not apply. List skipped work, uncertainty and any unverified device or network behavior separately. Never report an unobserved pass or count.

## Fast checks

- `npm run lint` checks syntax, generated shows and versioned first-party assets on the homepage, QR and error page. Update a changed reference with the first 16 lowercase hex digits of the file's SHA-256. Keep intentional unversioned legacy scripts separate.
- `npm run typecheck` uses strict TypeScript checkJs with no emit for the release checks and concert generator. The legacy browser application is outside this initial type boundary.
- `npm run test:guardrails` uses disposable fixtures. Never generate the reviewed public file list from an unreviewed build. Inspect each intentional addition or removal in `scripts/public-files.list`. Check the final artifact for missing or unexpected files, links and forbidden paths. No check here publishes anything.
- Playwright and Vitest reject focused suites. Use command-line file filters for local investigation. Full CI must still pass on the final SHA.

## Tool choices

The locked Playwright (Apache-2.0) and Vitest (MIT) runners already understand focused suites. Their own switches handle selection more reliably than text searches. parse5 (MIT), already present through jsdom, parses HTML without executing page code. TypeScript 5.9.3 (Apache-2.0) and Node 24 declarations (MIT) check the existing JavaScript without a runtime migration. The artifact inventory reuses the project's reviewed public-bundle manifest. Node built-ins check the actual filesystem without a packaging service.
