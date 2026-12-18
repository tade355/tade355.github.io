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

- 2026-12-19 (Claude): Machine Status & Maintenance has a Suggested problems tab (`views/dozerProblemSuggestions.js`, rules in `dozerProblemSuggest.js`, numbers in `rules.js`). It reads Pending/Approved/Paid requests (and Breakdown/Repair maintenance logs as extra evidence) that name a dozer, classifies the wording by a keyword table, and lists a suggestion when the same problem type is requested again within 30 days (5 for routine oil and top-ups, `DOZER_PROBLEM_ROUTINE_COUNT`), the wording says a part has failed, or one dozer has 500,000 or more requested in 14 days. Resends are merged by `uniqueFinancialRecords`; only names in the fleet register count as a dozer (a request naming two dozers shares its amount); "hydraulic oil", "transmission and hydraulic" and "topping" are servicing, not faults. Nothing is written until a person clicks Confirm (raises a normal `dozer_issues` case, text starts `[Suggested: Type]`) or Dismiss (remembered in `dozer_problem_decisions`; a newer request brings it back).
  Waiting on the owner: nothing to run (20261218_dozer_movements.sql and 20261219_dozer_problem_decisions.sql were run on 19 Dec; checked read-only). The 500,000 spend limit, the 5-request oil threshold and the keyword table are my assumptions: tell me the right figures and any wording that is missed or wrongly caught. On live data from 15 Oct the rules gave 8 suggestions.
  Next agent: `tools/dozer_problem_smoke.cjs` covers Confirm, Dismiss and the missing-table notice; `el()` writes `disabled: false` as the attribute `disabled="false"`, so set `.disabled` after creating a button. Suggestions only use requests the viewer may read, so a supervisor sees fewer than Admin. 694 tests pass.

- 2026-12-17 (Claude): Fleet > Roster has a Move / Demobilize Dozer button (`dozerMove.js` plans it, `views/fleet.js` is the form). Pick the dozer, the date it left, the new project and the date it starts: it sets `current_project`, `current_project_since`, `deployment_from` and `deployed_to`, clears `demobilized_at`, and moves the assigned operators' `assigned_project` with it (inventory is saved first, because the operator trigger from migration 0059 needs the dozer to be on the project already). Demobilise only sets `demobilized_at`, Idle, no project, and releases the operators. Refused: leaving before the last report at the old project or before it arrived, mobilising to an inactive project, dates more than a week ahead. No SQL needed for the move itself. Each move is also logged in Fleet > Movements (table `dozer_movements`, collection `dozerMovements`, optional and direct). Admin can correct or delete an entry: correcting a dozer's LATEST entry also corrects its `current_project`, `current_project_since` or `demobilized_at` (`planMovementEdit`); older entries are log only; deleting never moves the dozer back. Earlier moves (Pastor, Emma, EMG-004) are not backfilled.
  Waiting on the owner: run `erp/supabase/20261218_dozer_movements.sql` once (written, NOT run); until then the move form works but shows a notice and does not log, and the Movements tab shows a setup message. Move Emma/Bobo or any future dozer from the page instead of SQL; `demob_emma_bobo.sql` given in chat is still separate (it also records the tank loss).
  Next agent: `tools/dozer_move_smoke.cjs` covers the form; diesel left in a tank is not moved between project stocks by this form (book a Tank Transfer if the project split matters). The smoke also covers logging, editing and the missing-table notice. 675 tests pass.

- 2026-12-16 (Codex): request forms suggest permitted approved/paid item names, units, supplier names and common descriptions; text choices never copy prices or quantities. Category hints require reviewed evidence or agreement with established correction guidance; the user must confirm, and item/category edits reset confirmation. Supplier and payee stay separate.
  Waiting on the owner: run `erp/supabase/20261216030250_request_entry_suggestions.sql` once. It adds supplier_name/category_review, stamps actor provenance and preserves every existing approval hash; no financial rows are backfilled. Before setup supplier entry is disabled and submissions omit new columns; category confirmation/text hints still work.
  Next agent: run request_entry_suggestions_smoke and request_entry_suggestions_db_test plus unit/request/approval checks. Keep logistics cost_basis reserved for logistics. The migration verifies old hashes and excludes review metadata from material hashes, while supplier changes remain material. Never learn categories from unreviewed erroneous Other records.


- 2026-12-16 (Claude): option lists for choosing a project or person no longer show completed or on-hold projects, or suspended, dismissed or archived staff: Daily Dashboard project picker, fuel credit, fuel workflow, diesel management, imprest import, budgets, dozer issues, machine handover and the allowance reconciliation operator list now use `selectableProjects` / `selectableEmployees` (`selectionOptions.js`). Left alone on purpose, because they read history: Profitability, Income and Expenditure, revenue reconciliation, contract rates, Staff Activity, Person History, allowance statements and report downloads.
  Waiting on the owner: nothing. A record whose project or person is no longer selectable still displays; it just cannot be picked for new entries.
  Next agent: a new select for projects or staff must go through the two helpers. 658 tests pass; 15 routes opened at phone and desktop width.

- 2026-12-16 (Codex): expanded beneficiary suggestions to operator allowance requests and optional account lookup panels in salary, allowance payment, expense, owner settlement and loan repayment forms. Signed/legacy request payment lookups use only the approved request. Lookup fields are unnamed/reference-only and do not enter financial payloads or drafts. No SQL or financial records changed.
  Waiting on the owner: nothing; refresh after deployment.
  Next agent: payment_account_suggestions_smoke verifies lazy scoped reads, claim payload/token integrity, no Enter-key auto-submit and unchanged payment payloads; run HR/payroll, allowance and payment queue checks too. Preserve beneficiaryAccountAccess as a lazy data boundary: all route requirements remain unchanged; history asserts its two required collections on first use.

- 2026-12-16 (Codex): Fund Request forms suggest complete previously used beneficiaries from filterFundRequests-permitted history. Explicit selection fills name/number/bank together, retains leading zeros, permits edits and clears stale autofilled values when the selected name changes. No financial records, browser bank-detail storage, extra data loads or SQL changes.
  Waiting on the owner: nothing; refresh after deployment.
  Next agent: beneficiaryHistory unit tests and beneficiary_suggestions_smoke cover scoped visibility, ambiguous names, editable details, keyboard use, leading zeros and phone/desktop themes. Never feed unfiltered payroll or request data into suggestions.

- 2026-12-16 (Claude): the Actions/Flags card is folded by default in the Daily Operations Dashboard (on screen, `views/dailyDashboard.js`) and in the downloaded HTML (`dashboardHtml.js`). It is a native `<details>` showing the flag count and the critical count; it opens on click, opens automatically for printing, and the on-screen open state is remembered in `localStorage` (`ddFlagsOpen`).
  Waiting on the owner: nothing. Regenerate a downloaded dashboard to get the folded card; old files are unchanged.
  Next agent: `flags` items are `{text, action, tone}`; keep the on-screen and downloaded versions in step. 654 tests pass; dailyDashboard smoke passes at 390 and 1440 px.

- 2026-12-16 (Codex): allowance statements retain excluded trekking/maintenance/repair/test-running/idling activity with recorded excluded hours, zero allowance and source reason/remark in preview, CSV and print. Mixed days keep payable hours separate; informational entries do not change earnings, payments, checkpoints or balances.
  Waiting on the owner: nothing for the display change; the separate allowance-claim overlap blocker needs a current read-only SQL check before a database correction. No payroll or payment records changed.
  Next agent: run allowance_excluded_days_smoke, allowance_settlement_cutoff_smoke and allowance_records_layout_smoke; preserve saved payroll and prevent excluded activity from accruing pay.

- 2026-12-15 (Claude): an operator can be paid the same amount twice in one day. Expenses whose description is "Operator allowance payment — manual entry" (typed with Record payment) are never merged by `uniqueFinancialRecords`; imported and resent copies still are. The button now asks "Record another payment of the same amount?" instead of refusing. Same session, earlier: the expense duplicate key includes the payee (two operators paid the same amount on one day were collapsed into one on screen and in every total). Nothing was ever deleted by these rules; they only hid rows.
  Waiting on the owner: nothing. Rows hidden by the old rule reappear on reload.
  Next agent: the manual-entry wording is matched by a regex in `requestDuplicates.js`; if that description text changes in `operatorAllowanceReconciliation.js`, change both (`requestDuplicates.test.js` fails if they drift apart for the typed case only through the wording, so keep them together). `tools/allowance_tab_data_smoke.cjs` covers the confirm-then-keep-both flow.

- 2026-12-15 (Claude): bug fixed: two expenses with the same date, amount, category and wording but DIFFERENT payees were treated as one resend, and the older one was hidden on screen (owner: "when I enter Joshua, Tope disappears"). `uniqueFinancialRecords` (`requestDuplicates.js`) now includes the payee in the key for expenses without a receipt reference; fund requests and receipt matches are unchanged. Nothing was deleted: the hide is display-only and no code writes `record_supersessions`. It also affected every total built from `store.get('expenses')` (allowance balances, Income and Expenditure, dashboards), so balances shown while two such payments existed were too low in spend / too high in balance owed.
  Waiting on the owner: nothing. Hidden payments reappear on reload.
  Next agent: the duplicate rule for expenses is still date + amount + category + wording + payee; two genuine identical payments to one person on one day collapse (the Record payment button warns first).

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

