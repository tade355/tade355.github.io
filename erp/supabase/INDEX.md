# Supabase SQL files

Run a new migration once in the Supabase SQL editor, in number order. `schema.sql` is the first full schema; the numbered files change it afterwards. The ERP keeps working if the newest migration has not been run yet (check the note against the file), but the feature it adds will be off.

**Run order and re-run warnings: see `RUN_ORDER.md`. To see which migrations are live, run `CHECK_MIGRATIONS.sql` (read-only).** The list below describes each file; do not rely on it for ordering, because numbered and dated files interleave and INDEX omits many of them.

| File | What it does |
|---|---|
| `schema.sql` | Emagrims ERP — Supabase schema |
| `seed_dozer_fleet.sql` | Seed data: real fleet roster provided by the client, entered after the |
| `seed_fleet_and_projects_2026.sql` | Seed data: additions to the real fleet roster and project list, provided |
| `002_fix_id_counter.sql` | Fix for the next_record_id() function: Supabase enables Row Level |
| `003_simplify_equipment_and_fix_type.sql` | Run this once in the SQL Editor. Two fixes found while migrating the |
| `004_prime_id_counters.sql` | The 32 real employees were bulk-inserted directly (with explicit IDs |
| `005_add_auth_columns.sql` | Adds real per-user login. Each employee gets a username (mapped behind |
| `006_require_authenticated.sql` | Now that real per-user logins exist, data access should require a |
| `007_operation_types.sql` | Daily Operations reporting now distinguishes between operation types |
| `008_projects.sql` | Projects becomes a real managed entity instead of a hardcoded list in |
| `009_income_expenditure.sql` | Fund Requests get a Cost Head (same categories as Expenses) so |
| `0010_dozer_categories.sql` | Widen fleet ownership from a binary Company/3rd-Party split into three |
| `0011_staff_memos.sql` | Staff Memos & Notices — printable internal correspondence (memo, notice, |
| `0012_rate_history.sql` | Rate/price history — so profitability and settlement calculations use |
| `0013_notice_board.sql` | Documents and Notices — company-wide announcements, meeting notices/agendas/ |
| `0014_fuel_credit.sql` | Fuel Credit Tracking — diesel and PMS collected on credit from filling |
| `0015_operation_type_rename.sql` | Corrects Daily Operations' operation-type list to match real field |
| `0016_project_expected_rate.sql` | Adds a per-project productivity target (Ha/day) so weekly actual area |
| `0017_maintenance_parts_labor.sql` | Adds a Parts/Labor cost split and external-contractor support to |
| `0018_expense_payee.sql` | Adds a recipient/payee field to Expenses — who the money actually went |
| `0019_operation_time_resumed.sql` | Adds an optional "Time Resumed" clock-time to Daily Operations reports, |
| `0020_operation_time_closed.sql` | Adds an optional "Time Closed" clock-time to Daily Operations reports, |
| `0021_project_milestone_fields.sql` | Adds a start date and total contract area to Projects, needed for the |
| `0022_dozer_parts_and_assets.sql` | Bulldozer parts withdrawal/utilization log (parts themselves live in |
| `0023_operation_diesel_tank_readings.sql` | Real per-day diesel tank readings on Daily Operations, matching the |
| `0024_tier_based_rls.sql` | Real per-tier database security, replacing the blanket "any signed-in |
| `0025_po_restock_and_inventory_withdrawals.sql` | Two related additions, both closing "not automated yet" gaps flagged |
| `0026_operations_downtime_and_block.sql` | Daily Operations: Block/Plot No. and downtime tracking (dozer breakdown, |
| `0027_diesel_consumption_rates.sql` | Per-dozer diesel consumption specs, set as basic info when adding/editing |
| `0028_resource_management_diesel.sql` | Resource Management: Diesel Management (3-level accountability) + moved |
| `0029_backfill_missing_diesel_columns.sql` | Catch-up migration: 0023 and 0027 were never applied to the live |
| `0030_revenue_reconciliation.sql` | Provisional (Daily Operations report) vs Verified (invoice) revenue |
| `0031_project_rate_operation_type.sql` | Contract rates on most projects aren't one blanket ₦/Ha figure — they're |
| `0032_loan_portfolio.sql` | Loan Portfolio: tracks borrowing from banks, directors, investors, and |
| `0033_payroll_amount_paid.sql` | Regular staff payroll (payroll_lines) gets the same amount_paid field |
| `0034_training_submissions.sql` | Backend for the Training module inside the ERP itself (a top-level |
| `0035_training_programs.sql` | Training programs: reusable definitions ("Management Trainee Training", |
| `0036_training_tab_switch_tracking.sql` | How many times a trainee left the browser tab during the Day 1 Knowledge |
| `0037_training_submissions_grading.sql` | Lets whoever reviews a Day 1 Knowledge Check submission mark it graded: |
| `0038_training_submissions_quiz_id.sql` | Training now has more than one knowledge check (Day 1, Session 1, and |
| `0039_project_item_manager.sql` | Bikes and other vehicles are moving out of the dozer-focused Fleet |
| `0040_machine_status_reports.sql` | Daily "General Machine Status Report" the site manager submits (per the |
| `0041_data_safety.sql` | Data safety (Oct 2026): atomic saves, an audit trail, an approval guard and an |
| `0053_partial_approvals_and_purchase_coverage.sql` | Partial fund approvals, auditable payment rows, and guardrails that prevent payment above the approved amount. |



| `0073_payroll_handoff_payments.sql` | HR-to-CEO approval handoff, read-only submitted payrolls, and per-staff installment payments with automatic outstanding balances and expense entries. Apply before using the updated payroll workflow. |

### 0059 — Personal operator dashboard

`0059_operator_portal.sql` adds project/dozer pairing, historical employee aliases and an authenticated personal dashboard API. It restricts Staff access to raw company finance and operational rows; the API returns only assigned-machine information and the operator's own work. Apply with the matching dashboard, issue and employee-form release. This migration is self-contained after 0043, 0046 and 0054 and does not depend on draft 0057 or 0058.


| 0060 | `0060_staff_archive.sql` | Recoverable staff archive; preserves historical employee references. |

- `0061_request_visibility_and_assignments.sql` — staff request tagging and database-enforced personal request visibility; finance-only payment rows.

- `0077_fuel_workflow.sql` — project-scoped fuel planning, CEO approval, numbered releases, atomic credit collections, stock issues, partial settlement and dated earlier costs.

- `0078_fuel_workflow_coo_approval.sql` — COO-only approval for fuel and earlier-cost workflows. Apply after 0077.


- `0079_edit_pending_reimbursement.sql` — lets the original submitter update an earlier-cost/reimbursement request while it is awaiting approval. Approved or paid requests remain locked.

- `0080_reimbursement_profit_period.sql` — validates reimbursement cost periods and requires a dozer code for maintenance reimbursements so costs can be allocated correctly.

- `0081_action_center.sql` — creates the assigned action list used by the Action Center and its personal alerts. Run before using meeting-action assignment.


- `0084_access_hardening.sql` — project-scoped supervisor access for finance and fuel vouchers; private training submissions, materials, and videos. Apply after 0083.

- `20261201_maintenance_job_links.sql` — audited links from dozer maintenance jobs to existing request lines, purchase receipts, stock withdrawals and supporting services. Adds actual completion dates; new link metadata is Admin/Accounts only. Run manually; existing screens work before setup.
- `20261205_daily_machine_handover.sql` — immutable, project-scoped finalised daily machine reports with revision history. Run manually to enable Finalise / Save Revision. Preview, HTML, PDF printing and image exports work before setup. Does not change financial records.
- `20261205_field_finance_boundary.sql` — blocks field roles from financial tables and raw project/fleet prices; supplies explicit, assignment-scoped operational references. Run before deploying its paired store change.

- `20261205_shared_machine_repairs.sql` — shared fault response history, secure operator views and repair-job links. Run manually; ordinary reporting and current replies work before setup. Daily Active status never closes repair cases.
- `20261205_allowance_opening_records.sql` — explicit opening balances and source references for allowance lines; preserves personal-pay privacy. Run before marking historical opening balances.
- `20261206_rental_credit_cycle.sql` — optional per-dozer rental credit cycle start. Earlier work and payments are retained outside the selected cycle.

- `20261205_operator_allowance_claims.sql` — self-only operator allowance cycles, immutable requests, unpaid B/F reservations, signed-payment integration and Accounts correction review. Apply manually after the existing A/B approval/payment setup; no historical balances are changed.

- `20261205_allowance_requester_roles.sql` — operators view only; project-scoped supervisors, HR and Olumide initiate allowance claims, with separate initiator and beneficiary. Run after the allowance-cycle setup.
- `20261208_diesel_balance_safeguards.sql` — confirmed daily supply, forward tank recalculation from explicit pre-6-Dec anchors, separate physical measurements, pending diesel checks and audited Olumide overrides. Run manually. Review anchor rows and pending reports after setup; earlier physical anchors stop propagation and require an audited anchor correction.

- `20261209_recruitment.sql` — Maintenance Manager public application form, private CV/cover-letter/photo uploads, two referees, HR/management shortlisting, interview decisions and immutable review history. Run manually before sharing the application link.

- 20261211_simple_logistics_requests.sql — allow all six simplified Logistics choices; preserve cost-date and duplicate safeguards. Run manually in Supabase SQL Editor.

- `20261211_private_messages.sql` — private direct and assignment-scoped project conversations, idempotent sends, read receipts and generic alerts. No existing module permissions change.
- `20261211_fund_request_reminders.sql` — requester/COO/CEO approval and payment reminders, immutable sender/time/note history, one-hour shared cooldown, in-app notifications and strict current-payment authorization. Run manually after A/B signatures; does not alter requests or payments.
- `20261211_gladness_allowance_requester.sql` — allows active EMP-35 with Accounts/Admin access to submit reserved operator allowance cycles. Requires existing allowance claims/requester setup; preserves atomic duplicate-period, stale-balance and B/F safeguards. Gladness must use the dedicated claim flow. Run manually; no historical balances change.

- `20261212_multi_activity_reports.sql` — one mobile report with activity lines; atomic saves and existing diesel/rental/allowance rules. See `MULTI_ACTIVITY_REPORTS.md`.

- `20261212_message_presence.sql` — availability states, independent browser-session heartbeats and short-lived typing indicators; run manually after `20261211_private_messages.sql`. Existing messaging remains usable before setup.

- `20261213_operator_allowance_fleet.sql` — include EMG-001/002/003 in private allowance/pay projections, preserving access and existing ledgers.

- `20261214_rental_credit_precision.sql` — widens paid/transferred rental days to ten decimal places so partial-day credits reconcile to exact currency allocations. No existing amounts or entitlements change. Run manually after `0081_dozer_rental_credit_ledger.sql`; the private receipt-reconciliation script includes this same migration.

- `20261214_dozer_vendor_credits.sql` — optional read-protected vendor credit ledger linked to existing paid requests, separate from dozer paid days. No financial data is inserted. Run manually if this table was not already created by an owner-authorized reconciliation; see `../RENTAL_VENDOR_BALANCES.md`.

- `20261214_rental_vendor_checkpoints.sql` — optional vendor-level accepted openings and linked existing receipts; finance read only. No business data inserted. Private accepted-balance SQL includes this setup.

- `20261214_rental_vendor_charges.sql` — referenced non-rental charges for accepted vendor accounts. Finance-only read/insert; no cash or operating records changed. Run after rental_vendor_checkpoints setup.

- `20261216030250_request_entry_suggestions.sql` — optional supplier names and server-stamped category confirmations on request lines. Run manually after the existing A/B/scoped-access setup. Preserves every existing approval hash and all financial records; the form remains usable before setup.

- `20261218_dozer_movements.sql` — optional movement history for Fleet > Movements (one row per dozer move or demobilisation, editable). Admin writes, Admin/Accounts/scoped Supervisors read, audited. No business data inserted; the Move / Demobilize Dozer form works before it is run but does not log the move.

- `20261219_dozer_problem_decisions.sql` — optional memory of Confirm / Dismiss decisions on suggested dozer problems (Machine Status & Maintenance > Suggested problems). Admin, EMP-8 and scoped Supervisors read and write; audited when 0041 is installed. Suggestions and Confirm work without it; a dismissal is only remembered after it is run.

- `20261221_price_quotes.sql` — optional table of historical quoted or paid unit prices from maintenance chats, shown in Purchasing > Price Glossary as "Quote (unverified)". Admin and Accounts read, Admin writes. No data inserted; load it with `tools/import_price_quotes.py` after running this.

- `20261221_rental_minimum_days.sql` — optional `inventory.rental_minimum_days` (agreed minimum paid days per rented dozer). Rental Statements shows a Minimum-day top-up for dozers that have worked fewer days. No data inserted; set the value per dozer with a separate update.
