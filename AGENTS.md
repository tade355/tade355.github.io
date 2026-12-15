# Emagrims ERP: working guide for coding agents

This repository is a static website (GitHub Pages) plus the Emagrims Ltd ERP in `erp/`. The ERP has no build step: plain ES modules in the browser, with Supabase (Postgres + REST) as the database. This file is everything an agent needs to keep running and extending it. Credentials are never stored here; see "Secrets".

## Where things are

| Item | Value |
|---|---|
| Live ERP | https://tade355.github.io/erp/ |
| Repo | `tade355/tade355.github.io`, GitHub Pages is served from `master` (pushing to `master` deploys in about a minute) |
| Working branch | `claude/emagrims-erp-build-v7cfod`; it is merged or pushed to `master` after every change |
| Tests | `npm test` (`node --test erp/js/*.test.js`, about 625 tests, no dependencies); `node tools/smoke_test.cjs` opens every page offline at desktop and phone width |
| Database | Supabase project URL and anon key are in `erp/js/supabaseClient.js`; row level security allows signed-in users only |
| ERP login used for scripts | user `olumide` (email `olumide@emagrims-erp.app`), password from the `ERP_PW` environment variable |
| Manual | `erp/MANUAL.md` |

Always verify after a push: wait for the deploy (`curl -s https://tade355.github.io/erp/js/<file> | grep <new text>`), then check the real page with `tools/screenshot_page.cjs` or `tools/dashboard_download.cjs`.

## Secrets

- Never write the ERP password, tokens or bank details into any file, commit, test or log. Read the password only from `ERP_PW`.
- The repo is public. Do not commit staff pay details, account numbers or private business notes. Private context lives outside the repo.
- Olumide-only features (report download, Data Import) are hidden in the UI (`erp/js/access.js`, owner flag `employees.is_owner` once migration 0041 is run) but are not enforced by the database. What the database does enforce after 0041: only Admin can set a fund request Approved or Rejected, only Admin or Accounts can set it Paid, and every change on money, diesel, reports and staff tables is written to `audit_log` (Admin read only).
- Backups: `python tools/backup_erp.py <folder outside the repo> --keep 12` writes a full JSON backup. The repo is public, so never schedule a backup that publishes data (for example a CI artifact).

## Code layout (`erp/js`)

- `main.js` boots the app, `router.js` lists every page in `ROUTES` (path, label, icon, allowed `tiers`, optional `guard`). `views/*.js` are the pages; tabs are built inside each view.
- `store.js` holds every collection in `CONFIG` (collection name, Supabase table, id prefix, child table). It maps camelCase fields to snake_case columns automatically, so a new column needs a migration in `erp/supabase/` and nothing else.
- `ui.js` (`renderTable`, `statCard`, buttons), `utils.js` (`el()`, formatters, `ico()`), `icons.js` (line icons, no emojis), `css/style.css` (design system: filter bars, `.stat-*` cards, `.dd-*` dashboard classes, `.table-wrap`).
- `rules.js` holds every number the business counts by (basis date, 25 L per hour, 250 L target, expected output, overtime, Sunday rates and bonus tiers, alert limits). Change a rule there, not in the module that uses it.
- Both dashboards read the same builder: `reportContext.js: dailyDashboardFor(project, date)` feeds the Daily Operations Dashboard, the downloadable HTML and the main Dashboard's alert centre; `attention.js` is the shared list of what needs attention (requests waiting, duplicates, vouchers, old stock count, missing reports, backup).
- `store.js` loads every table in pages of 1,000 (`storeHelpers.js`), saves a record with its line items through the database function `save_record_with_items` (migrations 0041 and 0042; there is NO fallback: `store.js` throws "migration 0042 is required" and saves are blocked until 0042 is run) and refuses an update when the row changed after it was loaded (`updated_at`).
- `whatsappParse.js` + `views/pasteEntry.js` (Paste Entry page): paste a WhatsApp message, preview rows, confirm to save. `personHistory.js` is the HR > Person History tab. `auditLog.js` reads the audit trail shown in Backup & Data.
- Libraries are served from `erp/vendor/` (no CDN). Rebuild steps are in `erp/vendor/README.md`.
- Logic that needs tests is kept pure (no store or DOM imports; a `ctx` object is passed in): `rules.js`, `attention.js`, `requestDuplicates.js`, `whatsappParse.js`, `personHistory.js`, `auditLog.js`, `storeHelpers.js`, `dailyDashboardData.js`, `dashboardBasis.js`, `opEconomics.js`, `agoPlanData.js`, `importPlan.js`, `dieselSupply.js`, `askErp.js` and `askErpFacts.js`, `rexInvoice.js`, `workOrderParse.js`, `searchCatalogue.js`. `reportContext.js` builds the `ctx` from the live store. `profitStats.test.js` runs the real store, `computeProjectStats` and `dailyDashboardFor` on a fixture ledger (tests set `globalThis.__erpTestSupabase` before importing the store); its expected figures are worked out by hand from these rules, so add a case there when a profit rule changes.
- `dashboardHtml.js` produces the downloadable dashboard HTML; `views/dailyDashboard.js` is the on-screen version. They must show the same numbers.
- Adding a page or tab: add the route or tab, then add it to `searchCatalogue.js` so the global search finds it. Keep the filter-bar and card styles uniform.

Style: match the surrounding code (comment density, naming, `el()` helper). No emojis in the UI. Every new rule gets a unit test.

## Database conventions

- Ids are text such as `FR-114`, created from the server function `next_record_id` (parameter name `p_prefix`). The counter can lag behind the highest existing id, so keep drawing until the number is above the table's maximum (`tools/erp_rest.py: nid`).
- Parent and child tables: fund requests have `fund_request_items`, machine status reports have `machine_status_report_lines`, payroll runs have lines, and so on (see `CONFIG`).
- To change data without the UI, use `tools/erp_rest.py` (login, `get`, `ins`, `upd`, `nid`). Never delete a record you did not create; correct it and say so.
- Reads of a changed record: check the table and the dashboard afterwards.

## Business rules the code depends on

Dashboard basis starts **10 Oct 2026** (`DASHBOARD_BASIS_FROM`). Dates before it use the older Profitability rules and must not move.

**Diesel**
- Chain per dozer from the basis date: opening = previous closing + diesel supplied; used = 25 L per hour (20 L per hour after 8 hrs); closing = opening - used. Diesel marked "not tank fuel" or "maintenance diesel" in the distribution notes is outside the chain.
- A closing reported by the site (`operations.closing_diesel`) is the physical tank level. The dashboard flags a difference ("Closing restated") and builds the next fueling request from the reported closing.
- Fueling request for tomorrow: 250 L target (8 hrs x 25 L + 50 L reserve) less closing, for the dozers working tomorrow, less diesel on ground.
- Diesel on ground = latest stock count + diesel collected since (excluding collections whose notes say sold) - diesel distributed since.
- Diesel moved from one machine to another (drilled out of one tank into another): book it with `purpose` = `Tank Transfer` (or `Tank Drill`) and a `recipient` (`fuelLedger.js`); `siteFuelIssues` leaves these out so the site total shows only what came from site stock. Older data uses a positive row for the receiver and a negative row (litres below zero) for the donor; both still work. Tank loss, `[MAINTENANCE FUEL]` and drilled recovery returned to site stock are also handled in `fuelLedger.js`.
- Site issues: a confirmed row in `diesel_site_distributions` overrides the manager's reported supply; an unconfirmed report counts provisionally (`pendingSiteFuelIssues`); a guarded report (`dieselSafeguardVersion` 1) is kept out of stock. Multi-activity reports tier fuel across activities in the same report and across earlier reports that day.
- Diesel rates: the 25 L and 20 L per hour live in `rules.js`; `constants.js` (`DEFAULT_DIESEL_RATES`), `fuelWorkflow.js` and `dozerRentalPolicy.js` now read them from there and `rules.test.js` fails if a copy drifts. Do not type 25, 20 or 10,000 into another file.
- Known open point (12 Dec 2026): for non-REX projects the chain starts at the dashboard's "Cumulative since" date (`dailyDashboardData.js:65`), not always at 10 Oct 2026. Waiting on the owner to decide which is right.
- Station collections: a collection whose notes say "sold to" (matched anywhere in the note, `isSoldOn` in `dieselSupply.js`) is not site diesel; the usual wording is "Sold to the CEO". When part of a collection is sold, split it into two rows (supplied and sold).
- Station price history is in `rateHistory.js`; the Midejab station is `Midejab Ltd`.
- Station ledger and tracker: collections minus payments; the Excel tracker must agree with the ERP station balance.

**Operators and dozers**
- Owned fleet operator allowance: day rate prorated by hours / 8 (the operator's own rate; Jessie's is lower), plus overtime at the configured rate per hour beyond 8. On Sundays the rate is a flat 50,000 per day for everyone, with overtime still beyond 8 hrs. `ownedOperatorAllowance.js` is the single source.
- Rented and partnership dozers are costed hours x hourly rate. A **deal day** (`workType = Business`) is not accrued to the owner (`dozerCostFor` in `dashboardBasis.js`): a rented dozer costs hours x (daily rental / 2 / 8) (Collins: his flat deal-day rate), a partnership dozer costs the `businessAmount` paid, an owned dozer costs hours x hourly rate. (Until 14 Dec 2026 this line said every deal day costs the amount paid; the code does that only for partnership dozers.) Deal days never appear in owner settlements.
- Dozer rent settlements (`dozer_owner_settlements`) count office days only.
- Dozer payroll runs (`dozer_payroll_runs` and lines) record days, rate, overtime and amount paid per operator per day.

**Sunday bonus policy (supervisors)** in `supervisorSundayAllowanceBasis`: per supervisor per Sunday, 3 or more dozers at 6 hrs or more = 20,000; 2 dozers = 10,000; 1 dozer = 5,000; then 5 or more days worked Monday to Saturday = full, 3 to 4 days = 50%, 2 or fewer = none. Mechanics: 5,000 to 10,000 for minor Sunday support repairs only. Dates that fall on a Saturday or Monday are treated as the nearest Sunday.

**Fund requests**
- A request has a date, items and a status (Pending, Approved, Paid, Rejected). There is no paid-date column, so when a request is paid later its `date` is moved to the payment date and the original date is kept in the description.
- Approved and Paid requests count as spend on the dashboard and in Income and Expenditure. Maintenance requests count under Machine Recovery (maintenance incurred), not operations profit.
- Duplicates: the site manager resends requests. Check for an existing request with the same description and amount before adding one.

**Other**
- Revenue is hectares x the project rate per hectare (Phase 1 Kangidi: 845,000 per ha). Expected output is 1.3 ha per 8 hrs.
- PMS (petrol) is collected at the station, priced as recorded, and costed under "PMS - Tacoma" unless the note says maintenance or unexplained.
- Diesel logistics: 50 per litre supplied to company-owned and rented dozers.
- Rex work-order invoices, letterhead and CEO signature live in `rexInvoice*.js`, `views/workOrderInvoices.js` and `erp/assets`.

## Working with other agents (Claude and Codex share this repository)

The owner uses both Claude Code and ChatGPT Codex on this ERP, one after the other and sometimes in the same week. `master` is the single source of truth; the live ERP is whatever is on it.

1. **Start every session by reading the current state.** Use a full clone (`git fetch --unshallow` if it is shallow: a shallow clone makes history look rewritten), `git fetch origin`, then `git log --oneline -15` and the newest notes in `erp/*.md`. Do not work from a stale branch or from memory of an earlier session.
2. **Build on what is there.** Do not rewrite, rename or "tidy" another agent's work unless the owner asked. If something looks wrong, say what and why in the hand-off note and fix only what you were asked to fix.
3. **One area at a time.** Before changing a page or module, check `git log -5 -- <file>`; if it changed in the last day or two, keep your change small and say so in the commit message.
4. **Small, tested commits straight to `master`** (see "Always verify after a push" above). Run `npm test` and the matching `tools/*_smoke.cjs` for the page you touched.
5. **Migrations are never run silently.** Write the SQL file in `erp/supabase/`, add it to `INDEX.md`, make the app work until it is run, and tell the owner to run it and in what order. Say in the hand-off note which migrations are written but not yet run.
6. **Data changes** are made with `tools/erp_rest.py` or the Data Import page, never by deleting a record you did not create, and are reported to the owner as recorded, assumed, needs a decision.
7. **Leave a hand-off note** at the end of a session: add a dated entry below (three lines: what changed, what is waiting on the owner, what the next agent should check). Keep the last ten entries; delete older ones.

### Hand-off notes (newest first)

- 2026-12-15 (Claude): an operator can be paid the same amount twice in one day. Expenses whose description is "Operator allowance payment — manual entry" (typed with Record payment) are never merged by `uniqueFinancialRecords`; imported and resent copies still are. The button now asks "Record another payment of the same amount?" instead of refusing. Same session, earlier: the expense duplicate key includes the payee (two operators paid the same amount on one day were collapsed into one on screen and in every total). Nothing was ever deleted by these rules; they only hid rows.
  Waiting on the owner: nothing. Rows hidden by the old rule reappear on reload.
  Next agent: the manual-entry wording is matched by a regex in `requestDuplicates.js`; if that description text changes in `operatorAllowanceReconciliation.js`, change both (`requestDuplicates.test.js` fails if they drift apart for the typed case only through the wording, so keep them together). `tools/allowance_tab_data_smoke.cjs` covers the confirm-then-keep-both flow.

- 2026-12-15 (Claude): bug fixed: two expenses with the same date, amount, category and wording but DIFFERENT payees were treated as one resend, and the older one was hidden on screen (owner: "when I enter Joshua, Tope disappears"). `uniqueFinancialRecords` (`requestDuplicates.js`) now includes the payee in the key for expenses without a receipt reference; fund requests and receipt matches are unchanged. Nothing was deleted: the hide is display-only and no code writes `record_supersessions`. It also affected every total built from `store.get('expenses')` (allowance balances, Income and Expenditure, dashboards), so balances shown while two such payments existed were too low in spend / too high in balance owed.
  Waiting on the owner: nothing. Hidden payments reappear on reload.
  Next agent: the duplicate rule for expenses is still date + amount + category + wording + payee; two genuine identical payments to one person on one day collapse (the Record payment button warns first).

- 2026-12-15 (Claude): bug fixed: HR > Operator Allowance opened with an EMPTY payment history (and wrong balances) unless another page had already loaded `expenses`, because `views/hr.js` loaded the tab's code with a plain `import()` and never asked for its data (the HR page contract is 7 tables; the tab needs 14). It now uses `loadDataView` for `dozerPayroll.js` and `operatorAllowanceClaims.js`. Deleting a payment also shows a "Deleted: ..." line. The owner's report was "delete empties the whole section"; I could reproduce the empty history on a fresh open but not the delete itself, so the delete cause is unconfirmed. Audited every other `renderLazyPanel`: only this one was missing; the Purchasing glossary is covered by its page contract.
  Waiting on the owner: nothing. Ask them to retest delete on a fresh open of HR > Operator Allowance.
  Next agent: any new tab that imports a view must go through `loadDataView('views/x.js', ...)`, or its data is only there by luck. `tools/allowance_tab_data_smoke.cjs` covers this tab with the Dashboard preload switched off.

- 2026-12-15 (Claude): the Dashboard was the slow click: its data contract is 42 of 51 tables (owner saw "4 of 42 data collections ready"). Now, once the opening page has its data, `main.js: preloadDashboard` fetches those tables in the background for accounts that can open the Dashboard (Admin, Accounts), skipped on data-saver or 2g. `store.prefetchCollections` queues them at priority 5; opening any page promotes its queued reads, and `store.isLoading()` ignores background reads so Home never shows a false "Loading" notice (`collectionLoader.foreground()`). Trade-off: Admin and Accounts now download the Dashboard's tables on every open, in the background, and the 10-minute refresh keeps them current.
  Waiting on the owner: nothing. If egress or slow phones become a problem, remove the `.then(preloadDashboard)` call in `main.js`.
  Next agent: the Dashboard's contract (`tools/page_data_requirements.cjs`) is generated from source; trimming it means trimming what the Dashboard code reads. `tools/dashboard_preload_smoke.cjs` covers the preload.

- 2026-12-15 (Claude): faster open. Added `vercel.json` (root): files under `/erp/js` and `/erp/css` requested with a `?release=` hash are cached for a year (`immutable`; the hash is the file's content, so it cannot go stale); `/erp/vendor` and `/erp/assets` are cached for a day. Vercel's default was to revalidate every file on every open. GitHub Pages ignores this file and keeps its own 10-minute cache. Also `fetchCollection` now reads `employee_directory` in parallel with `employees` (one fewer round trip at sign-in). Built on Codex's page-by-page loading; none of it was changed.
  Waiting on the owner: nothing. Check after deploy that the Vercel project root is the repo root (the headers only apply if `/erp/js/...` is served from there).
  Next agent: real post-login timings need `ERP_PW`; use `store.getHealth()` (read durations and record counts per collection) to find the slowest tables. Queue concurrency is 4 (`collectionLoader.js`); raising it is untested. `tools/scoped_loading_smoke.cjs` needs `smoke-tmp/repo-history` (not present here).

- 2026-12-15 (Claude): Delete button on the Operator Allowance payment history (HR > Operator Allowance, Admin only). It asks for confirmation, deletes only that `expenses` row, and is disabled for a payment linked to a fund request or payroll payment (`allowancePaymentDelete.js`). `unusedId` in `store.js` no longer draws ids one at a time when the server counter lags behind the saved records: it jumps past the highest id held in the browser (every candidate is still checked against the table). The cause of the owner's intermittent "Record payment" failures is NOT confirmed; counter lag is the likely one.
  Waiting on the owner: nothing required. Optional SQL was given in chat (not a migration) to raise the `EXP` row in `id_counters` to the highest `EXP-n`.
  Next agent: if "Record payment" still fails, get the exact pop-up text from the owner. `tools/allowance_payment_delete_smoke.cjs` covers the button; 651 unit tests pass.

- 2026-12-15 (Codex): replaced the whole-store navigation barrier with generated page/tab data contracts, four-slot shared loading, complete per-collection commits, safe post-save revisions and bounded read/auth timeouts. Stable per-file addresses/core preloads and deferred ancillary code reduce cold loads. Existing vendor/checkpoint/Osaro features are preserved.
  Waiting on the owner: nothing; no SQL, financial records or schema changed. Refresh once after deployment. See erp/PERFORMANCE_LOADING.md; run node tools/version_modules.cjs <release> to regenerate both dependency contracts and content hashes before publishing.
  Next agent: 646 unit tests, 28 routes at phone/desktop widths, scoped 2001-row/failure/retry/backup, startup, paging/export/print and lazy-tab checks pass. Preserve complete required histories, strict global backup checks, source-version cache invalidation and no automatic retry/abort of financial writes. Direct-view fixture tests stub readiness; full-boot tests use the actual loader.

- 2026-12-15 (Codex): separate Osaro financial WhatsApp update alongside the unchanged daily English/Chinese messages. Uses accepted openings, existing receipt links, per-dozer rental accrual and referenced other vendor charges from the same Rental Statements builder. Other-charge entries are liabilities, not new cash payments. Reference/fingerprint uniqueness and linked-source checks prevent common duplicate posting.
  Waiting on the owner: run `20261214_rental_vendor_charges.sql` once to enable other-charge records. No live records or private amounts were inserted. The owner supplied confirmation that the earlier accepted opening/receipt SQL succeeded.
  Next agent: run osaroFinancialMessage tests, vendorCharges tests and the Osaro finance/owner message smoke tests. Keep the day-based message and WeeWood English/Chinese formats unchanged; do not auto-import internal remarks or treat cash as another charge.


- 2026-12-14 (Codex): rental statements optionally use dated accepted vendor openings and links to existing receipt sources. Earlier accrual is replaced at vendor level; linked cash replaces its dozer/reserve allocations once. Dozer hours and day entitlements stay unchanged. Linked receipt amounts cannot be allocated again as fresh cash.
  Waiting on the owner: run the private accepted-balance SQL, which includes `20261214_rental_vendor_checkpoints.sql`; no live database records have been changed by this code deployment.
  Next agent: verify vendorCheckpoints tests, linked-source mismatch/export guards, from/to carry-forward, selected-dozer blocking and rental statement printing. Keep private financial data out of the public repository.


- 2026-12-14 (Claude): layout and safety pass, all on master (done 12 Dec). Daily Operations Dashboard, Station Ledger and Operations tables use the compact register style with right-aligned figure headings (`renderTable` now takes `column.numeric` and `column.shortLabel`; `.compact-record-table td.cell-wrap` is narrower); diesel and overtime rates have one source in `rules.js` (`rules.test.js` fails if a copy drifts); removed the unused `views/dashboard.js` and `views/dashboardFleet.js` and the duplicate sidebar entry; added `erp/supabase/RUN_ORDER.md` (order for 0041 onward, files that must never be re-run); `tools/smoke_test.cjs` now fails when a page is redirected to home.
  Migration check run by the owner on 14 Dec 2026 (`erp/supabase/CHECK_MIGRATIONS.sql`, results in RUN_ORDER.md): everything is live except `20261205_shared_machine_repairs.sql`, which the owner still has to run; the three newest files (`20261213_operator_allowance_fleet`, `20261214_rental_credit_precision`, `20261214_dozer_vendor_credits`) were not covered, so re-run the check after the owner runs them. Waiting on the owner: whether the diesel chain should always start 10 Oct 2026 (for non-REX projects it starts at the dashboard's "Cumulative since" date, `dailyDashboardData.js:65`); the October decisions (duplicate oil requests FR-78 and FR-112, Gladness's 19 Oct oil request).
  Next agent: read-only review found privacy gaps that depend on which migrations are live (payroll run headers readable by Staff, `remote_sync_queue` open to all signed-in users, `fuel_workflows` data readable by any employee on the project, anon can call `next_record_id`). `computeProjectStats` and the daily dashboard now have fixture tests (`profitStats.test.js`); the deal-day rule in this file was corrected to match the code. The full `tools/smoke_test.cjs` run takes about 8 minutes: do not pipe it through `tail` with a short timeout. In your own screenshot scripts wait for the My Work Today heading before changing the hash, or the router sends the page home.

- 2026-12-14 (Codex): daily rental owner updates now say No work instead of Report pending, with matching Chinese wording and no pending-report footer. This is display wording only; no hours, paid days, cycle boundaries or records changed.
  Waiting on the owner: nothing; no SQL required.
  Next agent: rentalOwnerMessage tests and phone/desktop rental_owner_message_smoke pass. Preserve vendor isolation and private-business exclusions.

- 2026-12-14 (Codex): rental vendor/settlement balances display company debit negative and company credit positive on screens, CSV and PDF/HTML. Separate vendor reserves load read-only, enter vendor summaries once, remain outside machine-day filters, and are excluded from allocatable cash. Latest split-payment and WhatsApp changes are preserved.
  Waiting on the owner: no additional SQL if dozer_vendor_credits already exists from an authorized reconciliation. Generic optional setup is 20261214_dozer_vendor_credits.sql; no migration or financial data was executed by this code release.
  Next agent: 619 unit tests and rental_statement, rental_payment_split and rental_owner_message phone/desktop smokes pass. Preserve source-payment capacity checks, cross-vendor separation, full-data exports and positive credit / negative debit labels. Private reconciliation files stay outside the public repository.

- 2026-12-14 (Codex): added vendor/date WhatsApp rental owner message previews under Rent Payments. WeeWood has separate English and Chinese copy actions/notes; other vendors use English. Messages use the existing capped owner-hour ledger, allocated days, transfers and configured cycle through the selected date, distinguishing pending reports from explicit no-work reports. No automatic sending or financial writes.
  Waiting on the owner: nothing for message generation; prior private receipt/precision setup remains separate and unconfirmed.
  Next agent: run rentalOwnerMessage.test.js and rental_owner_message_smoke.cjs. Preserve owner-only content: no private business hours, payments, financial margins or internal remarks.


- 2026-12-14 (Codex): rental payment allocation now accepts multiple dozers with unequal days, dated daily rates, calculated amounts and an unallocated balance. Uses the existing Accounts payment once, a fresh cap check and a single atomic multi-row insert; no new expense or payment is created. Statements read the same credits.
  Waiting on the owner: nothing for the split form; no live financial records or schema were changed. The separate rental-credit precision migration in the prior note remains unconfirmed.
  Next agent: test rental_payment_split_smoke.cjs, rentalAllocation tests and store.integration.test.js. The form supports two-decimal days on the existing schema; preserve prior private receipt work and financial access.


- 2026-12-14 (Codex): prepared generic rental-credit/transfer day precision migration; existing money and entitlements are unchanged. Private receipt bookkeeping is outside the public repo and uses current signed payment RPCs, separate mobilization/prior debt/current credits, strict duplicate guards and a repeat-safe transaction.
  Waiting on the owner: run the private receipt script (it includes 20261214_rental_credit_precision.sql), then share the result tables; neither schema nor financial data has been changed live.
  Next agent: preserve the new rental statements and allowance-fleet changes already on master. Recheck partial-day credits against currency, source receipt totals and unmatched payments after the owner runs the script; never publish the private payment file.

- 2026-12-13 (Codex): allowance statement live-work cutoff starts at its approved opening checkpoint. Previously, with no later saved run, pre-checkpoint operations could be replayed into the brought-forward balance. Later earnings, payments and saved-run coverage remain intact.
  Waiting on the owner: fresh SQL output to verify the requested private settlement in the live database; no data or schema changes deployed.
  Next agent: run tools/allowance_settlement_cutoff_smoke.cjs and allowance_records_layout_smoke.cjs. Synthetic cutoff/live/saved-run checks and all 594 unit tests pass. Keep settlement data private; do not claim live verification from synthetic tests.

## Migrations

SQL files in `erp/supabase/` (what each does: `INDEX.md`; the order to run them and the ones that must never be re-run: `RUN_ORDER.md`) are run by hand in the Supabase SQL editor. Shipping a migration file is not running it: after adding one, tell the owner to run it, and write the app code so it still works until then. Numbered and dated files interleave, so never sort alphabetically. What is live as of 14 Dec 2026 is recorded at the bottom of `RUN_ORDER.md`; re-run `CHECK_MIGRATIONS.sql` to refresh it.

## Daily runbook

1. **Receive the day's WhatsApp material** (end-of-day reports, diesel distribution list, requests, receipts, station collection report, machine status).
2. **Record it**, preferring the Data Import page (`tools/import_upload.cjs`, template in `erp/templates`) for reports, supply, collections, requests and payments. Use REST (`tools/erp_rest.py`) for anything the template cannot hold (payroll lines, machine status, maintenance logs, stock counts, closing diesel).
   - Daily Reports: one row per dozer; hours as reported by the manager; the ERP works out diesel used. Name ambiguous people by staff id.
   - Diesel Supply: litres per dozer per day (net of internal transfers between dozers).
   - Station collections from the station's own "Grand Total / Analysis" message, which is the authority; cross-check each day and the running grand total.
   - Stock count: Oki's on-site diesel at end of day.
   - Fund requests and payments: mark paid requests Paid and move their date; new receipts match existing requests first.
   - Also: dozer payroll run for the day, machine status report, maintenance logs for breakdowns and repairs, rent settlement update for rented dozers.
3. **Dashboard**: `node tools/dashboard_download.cjs <date> out.html "<dozers working tomorrow>"`, read it for flags, then send it.
4. **AGO planner** for the next day: `python tools/build_ago_planner.py ...`; raise fueling vouchers (diesel and PMS) when told; write the supply message ("No 1. Please supply Christopher with N liters Diesel tomorrow - dd Mon yyyy. Thank you.").
5. **Midejab tracker**: `python tools/midejab_tracker.py`; the closing balance must equal the ERP station balance.
6. Run `npm test` for any code change, push, confirm the deploy.

Every response to the owner should state what was recorded, what was assumed, and what needs a decision. Answer "straight": the decision first, the working second. Excel outputs should be simple tables; screenshots full width and uncut.

## Gotchas learned the hard way

- Never `pkill -f http.server` (it kills the agent's own shell). Playwright needs a Chromium; set `CHROMIUM_PATH` if it is not found.
- A table inside a view can be wider than the screen if a cell has a very long unbroken text; give the column `wrap: true` in `renderTable`.
- Dashboard downloads are generated by the real page, so deploy before regenerating.
- The reported-vs-calculated closing difference accumulates. Restating the calculated chain to the site's figure is a decision for the owner.
- Fractional hours: use the hours the manager reports; the start and stop times are kept as reported even if they disagree.
- Collection figures typed in chat can be wrong; the station manager's daily message wins. The 15 Oct 2026 AGO collection was entered as 2,550 L instead of 2,250 L and caused a 300 L gap that took a day to find.
- Do not mark requests Approved on the owner's behalf; leave them Pending unless told.

