# Emagrims ERP: working guide for coding agents

This repository is a static website (GitHub Pages) plus the Emagrims Ltd ERP in `erp/`. The ERP has no build step: plain ES modules in the browser, with Supabase (Postgres + REST) as the database. This file is everything an agent needs to keep running and extending it. Credentials are never stored here; see "Secrets".

## Where things are

| Item | Value |
|---|---|
| Live ERP | https://tade355.github.io/erp/ |
| Repo | `tade355/tade355.github.io`, GitHub Pages is served from `master` (pushing to `master` deploys in about a minute) |
| Working branch | `claude/emagrims-erp-build-v7cfod`; it is merged or pushed to `master` after every change |
| Tests | `npm test` (`node --test erp/js/*.test.js`, about 580 tests, no dependencies); `node tools/smoke_test.cjs` opens every page offline at desktop and phone width |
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
- Logic that needs tests is kept pure (no store or DOM imports; a `ctx` object is passed in): `rules.js`, `attention.js`, `requestDuplicates.js`, `whatsappParse.js`, `personHistory.js`, `auditLog.js`, `storeHelpers.js`, `dailyDashboardData.js`, `dashboardBasis.js`, `opEconomics.js`, `agoPlanData.js`, `importPlan.js`, `dieselSupply.js`, `askErp.js` and `askErpFacts.js`, `rexInvoice.js`, `workOrderParse.js`, `searchCatalogue.js`. `reportContext.js` builds the `ctx` from the live store.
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
- Rented and partnership dozers are costed hours x hourly rate. A **deal day** (`workType = Business` with `businessAmount`) is costed at the amount paid and is not accrued to the owner (`dozerCostFor` in `dashboardBasis.js`). Deal days never appear in owner settlements.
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

- 2026-12-12 (Codex): compact HR workspace and monthly/day-rate payroll, grouped employee forms, labelled pay fields, responsive summaries/registers and personal pay page. Existing approval, payment, draft and calculation handlers retained.
  Waiting on the owner: nothing; no SQL or financial record changes.
  Next agent: run tools/hr_payroll_layout_smoke.cjs for employee FormData, HR tabs, net-pay updates, CEO controls, payment limit and phone/desktop light/dark layouts.

- 2026-12-12 (Codex): compact allowance review, request cycles and personal work pages; aligned filters, earnings/payment/balance summaries and responsive record tables. Preserved allowance calculations, personal server projection, claims reservation and permission checks.
  Waiting on the owner: nothing; no SQL or financial record changes.
  Next agent: run tools/allowance_records_layout_smoke.cjs for dated amounts, excluded work, invalid ranges, duplicate-cycle blocking, view-only operators and phone/desktop light/dark layout.

- 2026-12-12 (Codex): compact Fund Request form, numbered sections, aligned allocations/items and sticky live total; maintenance cases distinguish original fault, latest response and folded response/history controls. Job and repair forms adapt to phone/desktop. Existing calculation, save and access rules retained.
  Waiting on the owner: nothing; no SQL or financial record changes.
  Next agent: run tools/workflow_layout_smoke.cjs for responsive light/dark forms, request totals, fault visibility, resolution guard and original optimistic-lock RPC.

- 2026-12-12 (Codex): refined My Work Today with a compact three-part overview, aligned task cards, clearer references and consistent role shortcuts. Existing role queues, access checks and data sources are unchanged; unavailable counts stay unknown.
  Waiting on the owner: nothing; no SQL or record changes.
  Next agent: run tools/role_home_layout_smoke.cjs for all role layouts, finance-link restrictions and Gladness allowance shortcuts; overview queue count is categories, not summed records.

- 2026-12-12 (Codex): redesigned Log Daily Report into five compact sections. Diesel shows editable manager supply/tank reading first, then read-only ERP previous-day carry-forward and expected closing. Previous-day display excludes earlier same-day reports.
  Waiting on the owner: nothing; no SQL or record changes.
  Next agent: keep the display-only carry-forward helper separate from existing diesel calculations; safeguard and multi-activity smoke tests verify confirmed/provisional separation and save behaviour.

- 2026-12-12 (Codex): combined daily AGO/PMS supply into one card with AGO first, PMS below and station breakdown rows; matched the downloaded HTML. Station rows use the same scoped collections and sold-diesel exclusions as existing totals.
  Waiting on the owner: nothing; no SQL or record changes.
  Next agent: preserve collection scope; dailyDashboardData.test.js verifies per-station totals, sale exclusion and HTML escaping.

- 2026-12-12 (Codex): refined the Daily Dashboard diesel tables after visual feedback: dark headers, aligned figures, compact rows, closing emphasis, folded help and phone comparison controls. Preserved the concurrent compact-table and requests-width fixes.
  Waiting on the owner: nothing for this visual release; no SQL or record edits. Owner confirmed the earlier messaging presence functions via query (31).csv.
  Next agent: preserve diesel calculations and default activity ordering; run tools/diesel_register_visual_smoke.cjs for layout checks.

- 2026-12-12 (Claude): joined after about two months of Codex work. Added this section; reviewed `master` (see the owner's chat for findings). Changed: one source for diesel and overtime rates, removed the two unused dashboard files (`views/dashboard.js`, `views/dashboardFleet.js`; the live Dashboard is `dashboardFleet2.js`), added `erp/supabase/RUN_ORDER.md`, corrected this file. Waiting on the owner: which migrations 0041 to 0084 and the dated files are live (fill in the table at the bottom of RUN_ORDER.md), the diesel chain start-date decision above, and the open October decisions (duplicate oil requests FR-78 and FR-112, Gladness's 19 Oct oil request). Next agent: confirm which migrations are live before relying on audit_log, the approval guard or `save_record_with_items`; the review found privacy gaps that depend on them (payroll run headers readable by Staff, `remote_sync_queue` open to all signed-in users, `fuel_workflows` data readable by any employee on the project, anon can call `next_record_id`) and no tests for `computeProjectStats` in `views/profitability.js`.

- 2026-12-12 (Codex): Teams-inspired Messages layout, read-eye receipts, availability choices and ephemeral typing support. Heartbeats identify independent sessions; hidden phone threads do not mark messages read.
  Owner confirmed presence functions via query (31).csv; the migration was run by the owner, not Codex.
  Next agent: verify presence RPCs are live before treating availability/typing as activated; existing chats and read receipts remain supported without this migration.

- 2026-12-12 (Codex): extended compact tables across shared ERP registers and custom reports; retained original controls, full CSV fields and financial calculations. Verified 580 unit tests, responsive light/dark checks, and 11 modules at desktop/phone widths.
  Waiting on the owner: no SQL or decisions for this presentation release.
  Next agent: preserve the shared defaults in tablePresentation.js/ui.js and custom-table enhancement in navigationState.js; keep merged-cell reports as scrollable matrices.

## Migrations

SQL files in `erp/supabase/` (what each does: `INDEX.md`; the order to run them and the ones that must never be re-run: `RUN_ORDER.md`) are run by hand in the Supabase SQL editor. Shipping a migration file is not running it: after adding one, tell the owner to run it, and write the app code so it still works until then. Numbered and dated files interleave, so never sort alphabetically. Which ones are live is unknown until the owner fills in the table in `RUN_ORDER.md`.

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

