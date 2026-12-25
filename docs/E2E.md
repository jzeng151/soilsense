# Browser demo smoke

`npm run e2e` uses the same `playwright` Chromium dependency as `npm run a11y` (no extra test runner). It exercises the real UI and backend, with fresh browser storage per case, no credentials, no mocked responses and no automatic retries. Failures exit nonzero; capability skips are named in stdout and JSON.

## Local (two terminals)

```sh
npm ci
npx playwright install chromium
npm run build
npm run db:migrate:local
npx wrangler dev -c wrangler.offline.jsonc --port 8785
```

In another terminal:

```sh
npm run e2e
# Optional: schedule one historical replay and try one Sprout question, not explanations:
E2E_REPLAY=1 E2E_AI=1 npm run e2e
# Separately allow automatic plan explanations (potentially multiple paid requests):
E2E_EXPLAIN=1 npm run e2e
```

Stop Wrangler with Ctrl+C afterwards. The suite connects to an existing server; it does not start, deploy, migrate or stop one itself. Offline dev normally reports AI as unconfigured and explicitly skips Sprout. Run `node --test scripts/e2e-guard.test.mjs` to test the request guard without a browser, server or network.

For an offline browser regression, run `node --test scripts/e2e-guard.test.mjs scripts/e2e-replay.test.mjs` with Chromium installed. It runs the CLI against a temporary loopback server with the real scheduled-check controls, synthetic history and other smoke pages, and no Worker. It overrides the target and opt-ins; no real replay, explanation or chat is sent. Malformed JSON, missing or non-array `runs`, and invalid rows must fail the case without any schedule request or pending-run wait.

### Explore regressions (disposable local state only)

For these additional checks, use a fresh offline database and add `--ip 127.0.0.1 --var FIELDS_ENABLED:on` to the Wrangler command above. Run `node scripts/verify-location-dialog.mjs http://127.0.0.1:8785` for ZIP reload, GPS privacy and keyboard checks, then `E2E_BASE_URL=http://127.0.0.1:8785 node --test scripts/verify-explore-workspace.mjs` for language changes during and after a plan, invalid prices, incomplete limits and lab values, correction, intentional clearing, zero values, and saved fields across pages and tabs. The latter briefly registers and removes two local demo fields. Use a disposable loopback Worker, not a proxy to a deployed site. It delays the initial plan in the pending-language and price-edit cases; replacement plans use the real Worker.

## Deployed targets

```sh
# Team URL: replace <team-app> with the configured Worker name.
E2E_BASE_URL='https://<team-app>.workers.dev' npm run e2e

# Jason's backup: read-only UI checks plus exactly one demo replay, no AI chat.
E2E_BASE_URL=https://soilsense-jason.jason-zeng151.workers.dev \
  E2E_REPLAY=1 E2E_OUTPUT=test-results/jason npm run e2e
```

Use an HTTP(S) origin without credentials. `E2E_BASE_URL` defaults to `http://127.0.0.1:8785`. Environment examples use bash (including Windows Git Bash).

### Safety and coverage

The smoke runner blocks the Cloudflare Insights script before it can submit analytics. It does not allow analytics POSTs or relax the application write checks. Service workers are disabled so they cannot bypass routing. Allowed POSTs use the real response, buffered without following redirects; a redirect fails the case rather than forwarding a request to an unchecked destination. The Sprout check therefore verifies the completed answer, not streaming latency.

By default the only permitted POSTs are same-origin `/api/wind-screen` and the Kansas journey's `/api/plan`. The app may still cache data or log usage. The smoke uses a nearby Finney point (`38.1095, -100.7061`), not the exact public demo point: logging a plan for a watched demo field can trigger a field-memory embedding even on a cache hit. The guard verifies the submitted coordinates. Cache-only targets need a plan warmed for this specific point and input combination.

The three opt-ins are independent and require the literal value `1`. Each permits only its own same-origin POST in the corresponding case. Unexpected writes fail the case. No admin token is read or supplied; no uploads, reviews, recurring watches, live checks or account actions are performed.

1. Landing map loads; EN → ES → EN changes both translated copy and `html[lang]`.
2. Kansas → field confirmation → questions → plan. Verify nonempty advice, rotation cards, source provenance/status rows and settled MODIS, SMAP and GRACE/well evidence cards. Missing cards and forever-loading cards fail; unavailable/incomplete evidence is not misreported as populated data. This targets the current `next` UI; an older deploy missing a card fails rather than silently reducing coverage.
   - **`E2E_EXPLAIN=1` only:** allow automatic `/api/research/explain` calls, potentially one per rotation card, which may incur retrieval and generation costs. Otherwise the runner aborts them locally so the UI can show its unavailable state. No explanation is fabricated. Stdout and `report.json` (`explainEnabled`, per-case `skippedExplanations`) distinguish these skipped requests from unexpected writes and skipped cases. A passing Kansas case does not verify AI generation, even with the opt-in.
3. **Opt in with `E2E_REPLAY=1`**: check FIELD_AGENT capability and open `/#/field-watch` directly, bypassing the Explore landing redirect. Wait for `finney-ks` history (including an explicit empty result) and allow up to 70 seconds for a pending check to settle. Click **Replay Late June 2022** once. The guard allows only the `jun-2022` replay for this farm. A concurrent run returned instead of a new one fails the case; the runner never cancels or retries. Require `status: dry` for the exact new run ID within 70 seconds, then reload and verify that same run renders as Dry spell. The run remains saved on the target and may incur embedding costs for research retrieval or field memory. No recurring watch settings change. Explicit `available=false` skips; broken capability APIs or missing controls fail.
   - The runner requires the current controls' validated `data-history` state. A history error, conflicting replay ID or snapshot label, or older UI without that signal fails closed. Only `{ "runs": [] }` counts as empty. For `jun-2022` the preset ends June 27; any supplied replay period (snapshot or metrics) must cover June 14–27, 2022 exactly. Legacy rows may omit a period, not supply a partial one.
   - In the app, **Try again** reloads failed options or history without scheduling anything. Each read (including its response body) times out after 15 seconds. A stalled write times out after 90 seconds and requires a fresh history read, not an automatic resubmission. The app polls after five seconds while pending and after one minute otherwise.
4. **Opt in with `E2E_AI=1`**: send one short question to Sprout (inference may cost money), await the completed answer and check every `[R#]` in the answer against exactly one displayed verbatim research passage with an HTTP(S) source URL. No citations is valid, not proof that retrieval worked. Explicit `configured=false` skips; a configured model that errors fails. Leave this off for read-only deployed checks.
5. `/#/admin/docs` displays an empty password token field with refresh/upload disabled and makes no document API requests.

Uncaught JavaScript errors and application `console.error` calls fail. Browser HTTP/resource error messages are collected, not automatically failed: signed-out `/api/auth/me` returns 401 and optional evidence can explicitly be unavailable. Every case records all console errors, failed HTTP responses and blocked writes; inspect these even on a passing run. The suite is a smoke check, not a full accessibility, security or model-quality audit.

## Artifacts

`test-results/e2e/report.json` contains per-case pass/fail/skip, reasons, elapsed times, browser version, runner checkout revision, console/page errors, HTTP failures, replay ID/result/timing and evidence/answer observations. `E2E_OUTPUT` selects another output directory. Failures also save a full-page PNG and heading/section inventory. The checkout revision identifies the runner, **not** the deployed Worker revision. Artifacts are gitignored; preserve them separately when needed. No auth storage state, request headers or secrets are captured.

## Verification snapshot (2026-11-15)

Runner based on `origin/next` `147d756`; Chromium `159.0.8154.6`. Local production assets: `index-izKgl1UA.js`.

| Case | Local offline, replay + AI enabled | Jason backup, replay enabled, AI off |
| --- | --- | --- |
| Landing EN/ES | PASS | PASS |
| Kansas plan and evidence | PASS | **FAIL**: plan, rotation cards and provenance render, but MODIS `Historical vegetation evidence` card is absent (neither present nor explicitly unavailable) |
| Field Watch replay | PASS, dry in 45,619 ms | PASS, dry in 45,402 ms |
| Sprout | SKIP: `configured=false` | SKIP: read-only AI opt-out |
| Admin token gate | PASS | PASS |
| Total | 4 passed, 0 failed, 1 skipped | 3 passed, 1 failed, 1 skipped |

Local replay: `finney-ks:jun-2022:2026-11-15T16:42:49.832Z`.
Backup replay: `finney-ks:jun-2022:2026-11-15T16:44:10.473Z`.
Both were read back from the API and rendered after reload. Neither run had uncaught JS errors or application console errors; HTTP-resource console errors were signed-out `/api/auth/me` 401s. The backup section inventory includes SMAP, GRACE/wells, economics and Evidence and limitations, but not the current MODIS card. No deployment was performed to hide this mismatch.

Other gates: `npm test` — 52 files passed, 3 skipped; 374 tests passed, 11 skipped. `npm run typecheck` and `npm run build` passed (existing large-bundle warning).
