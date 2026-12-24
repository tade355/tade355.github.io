# Migration run order (0041 onward)

`INDEX.md` describes what each file does. This file says **in what order to run them** and which ones are dangerous to run twice. Written 12 Dec 2026 from a read-only review; the order is the order the files were first committed, which is the order each was written against the schema before it. Nothing here has been run on the live database.

## Before you run anything

1. Check what is already live: paste `CHECK_MIGRATIONS.sql` into the Supabase SQL editor and run it. It is read-only and lists every file in run order as present, PARTLY, MISSING or cannot tell (for files that only change a policy or a function body). A gap (a later file present while an earlier one is MISSING) is what to look for. Also `select * from erp_schema_migrations order by 1;` (only about a third of the files record themselves there, so absence is not proof). After adding a migration, list it below and run `python tools/gen_migration_check.py` to regenerate the check.
2. Run only files you are sure have not been run. **Do not re-run a migration to be safe.** Several are not safe to repeat (see below).
3. Run files one at a time, in the order below, and read the result before the next.
4. Add every file you run to the "Run on live" column of the log at the bottom of this file.

## Order

On a fresh database run `schema.sql`, then `0024` and `0034` to `0040`; the other files before `0041` are already in `schema.sql` (a local replay of the older files against it only failed on `003` and `007`, which conflict with it). From 0041 the numbered and dated files interleave, so use this list, not an alphabetical sort:

1. `0041_data_safety.sql`
2. `0042_integrity_controls.sql`
3. `0043_scoped_access.sql`
4. `0044_cancel_approved_requests.sql`
5. `0045_record_supersessions.sql`
6. `0046_notifications_dozer_issues.sql`
7. `0047_supervisor_daily_scope.sql`
8. `0048_leave_notifications.sql`
9. `0049_hrm_leave_authority.sql`
10. `0050_workflow_notifications.sql`
11. `0051_commercial_notifications.sql`
12. `0052_report_submission_notifications.sql`
13. `0053_partial_approvals_and_purchase_coverage.sql`
14. `0054_remote_operations_controls.sql`
15. `0055_workflow_roles_and_module_readiness.sql`
16. `0056_operating_responsibility_matrix.sql`
17. `0059_operator_portal.sql`
18. `0060_staff_archive.sql`
19. `0061_request_visibility_and_assignments.sql`
20. `0062_operator_allowance_portal.sql`
21. `0063_budgets.sql`
22. `0064_asset_deployment_fields.sql`
23. `0065_stable_asset_code.sql`
24. `0066_ceo_coo_fund_approval.sql`
25. `0067_usage_monitor.sql`
26. `0068_personal_pay.sql`
27. `0069_fund_request_line_item_fields.sql`
28. `0070_chizon_emagrims_maintenance_history.sql`
29. `0071_rent_opening_balances.sql`
30. `0072_request_maintenance_equipment.sql`
31. `0073_payroll_handoff_payments.sql`
32. `0074_payroll_accounts_repair.sql`
33. `0075_offline_attendance_sync.sql`
34. `0076_dated_dozer_redeployment.sql`
35. `0077_fuel_workflow.sql`
36. `0078_fuel_workflow_coo_approval.sql`
37. `0079_edit_pending_reimbursement.sql`
38. `0080_reimbursement_profit_period.sql`
39. `0081_dozer_rental_credit_ledger.sql`
40. `0081_action_center.sql`
41. `0082_web_push.sql`
42. `0082_manager_imprest_distribution.sql`
43. `0083_project_diesel_stock_counts.sql`
44. `20261115_project_diesel_stock_counts.sql`
45. `20261115_non_dozer_diesel_use.sql`
46. `0083_manager_imprest_history.sql`
47. `20261116_payment_save_mapping.sql`
48. `20261116_dozer_name_migration.sql`
49. `20261121_global_dozer_name_migration.sql`
50. `20261121_machine_demobilization_and_redeployment.sql`
51. `0084_access_hardening.sql`
52. `20261129_ab_fund_request_signatures.sql`
53. `20261129_partial_approval_status.sql`
54. `20261130_coo_request_rejection.sql`
55. `20261130_logistics_cost_basis.sql`
56. `20261201_maintenance_job_links.sql`
57. `20261205_daily_machine_handover.sql`
58. `20261205_field_finance_boundary.sql`
59. `20261205_shared_machine_repairs.sql`
60. `20261205_allowance_opening_records.sql`
61. `20261205_operator_allowance_claims.sql`
62. `20261205_allowance_requester_roles.sql`
63. `20261206_rental_credit_cycle.sql`
64. `20261208_diesel_balance_safeguards.sql`
65. `20261209_recruitment.sql`
66. `20261211_simple_logistics_requests.sql`
67. `20261211_private_messages.sql`
68. `20261211_fund_request_reminders.sql`
69. `20261211_gladness_allowance_requester.sql`
70. `20261212_multi_activity_reports.sql`
71. `20261212_message_presence.sql` (after `20261211_private_messages.sql`; Codex has not run it)
72. `20261213_operator_allowance_fleet.sql` (after the allowance claims files)
73. `20261214_rental_credit_precision.sql` (after `0081_dozer_rental_credit_ledger.sql`; Codex prepared it, owner runs it)
74. `20261214_dozer_vendor_credits.sql` (optional; creates the vendor credit ledger if it does not exist yet)

(`0057` and `0058` do not exist; the numbering skips them.)

## Duplicates and overlaps

- Two files each carry 0081, 0082 and 0083. Run both of each pair, in the order listed above.
- `0083_project_diesel_stock_counts.sql` and `20261115_project_diesel_stock_counts.sql` create the same thing with different index definitions. Whichever runs first wins; run only one of them if neither has run, and prefer the numbered one.
- `20261205_allowance_requester_roles.sql` and `20261211_gladness_allowance_requester.sql` need `20261205_operator_allowance_claims.sql` first. An alphabetical order breaks this.
- `20261121_machine_demobilization_and_redeployment.sql` needs the `purpose` and `recipient` columns from `20261115_non_dozer_diesel_use.sql`.

## Needs something outside the file

- `0082_web_push.sql` needs the `pg_cron` and `pg_net` extensions enabled in Supabase first.
- `0046_notifications_dozer_issues.sql` and `0049_hrm_leave_authority.sql` fail unless the employees they name exist.
- `20261205_field_finance_boundary.sql` must be run before the app code that depends on it; without it, Projects and Inventory fail to load.
- `0042_integrity_controls.sql` must be run for saves to work (the app has no fallback for it).

## Do not run twice

Running these again silently undoes later work or resets data:

- `0043_scoped_access.sql` and `0084_access_hardening.sql` drop every policy on their tables and rebuild the older version, which removes the field-finance and operator-privacy policies added later.
- `0042_integrity_controls.sql` and `0045_record_supersessions.sql` redefine `erp_save_mapping`; a re-run loses additions made by `20261116_payment_save_mapping.sql` and `0081_dozer_rental_credit_ledger.sql`.
- Older definitions of `guard_fund_request_status`, `fuel_workflow_command`, `update_earlier_cost_request` and `validate_logistics_cost_basis` are replaced by later files; re-running the earlier file restores the old rule.
- `0076_dated_dozer_redeployment.sql` and `20261121_machine_demobilization_and_redeployment.sql` set `inventory.current_project` back to Blue Sky.
- `0069_fund_request_line_item_fields.sql` rewrites item rates.
- `20261208_diesel_balance_safeguards.sql` rebuilds diesel balances from 6 Dec 2026.
- `20261121_global_dozer_name_migration.sql` rewrites every text column in every table.

Files that fail cleanly on a second run (an unguarded `create policy`, `create trigger` or `add constraint`) are lower risk, but still do not run them again: 0040, 0046, 0047, 0053, 0054, 0055, 0056, 0072.

## Run on live

Checked on 14 Dec 2026 with `CHECK_MIGRATIONS.sql` (the first 110 files of the check, up to `20261212_message_presence.sql`):

- **Present:** every file with something to look for, except the one below. That includes 0041 to 0084 and everything dated up to `20261212_message_presence.sql`.
- **MISSING:** `20261205_shared_machine_repairs.sql` (none of `dozer_issue_updates`, `dozer_issue_jobs`, `can_manage_machine_issue`, `can_read_machine_issue` exist). Run it once: it is one transaction, so it either applies fully or not at all.
- **Cannot tell (18 files that only change a policy or a function body):** 004, 006, 0015, 0029, 0044, 0047, 0070, 0074, 0078, 0080, `20261115_project_diesel_stock_counts`, `20261116_payment_save_mapping`, `20261116_dozer_name_migration`, `20261121_global_dozer_name_migration`, `20261129_partial_approval_status`, `20261130_coo_request_rejection`, `20261211_simple_logistics_requests`, `20261211_gladness_allowance_requester`. Later files that depend on them are present, so they were very likely run.
- **Not checked yet:** the three files added at the end of the list (`20261213_operator_allowance_fleet`, `20261214_rental_credit_precision`, `20261214_dozer_vendor_credits`). Run `CHECK_MIGRATIONS.sql` again after regenerating it.

### Request form suggestions (16 December 2026)

Run `20261216030250_request_entry_suggestions.sql` once after the existing scoped-access and A/B signature setup. Pending owner action: not run by the agent. It adds optional supplier/review fields, verifies all existing approval hashes are unchanged and stamps reviewer provenance on future entries. No amounts, categories, expenses or payments are backfilled. Refresh the ERP after running it.

### Dozer movement history (18 December 2026)

Run `20261218_dozer_movements.sql` once (any time after 0041 and the scoped-access setup). Pending owner action: not run by the agent. Until then Fleet > Movements shows a notice and the Move / Demobilize Dozer form still moves the dozer, but does not log it.

### Suggested dozer problems (19 December 2026)

Run `20261219_dozer_problem_decisions.sql` once (any time after 0041 and the scoped-access setup). Pending owner action: not run by the agent. Until then the Suggested problems tab still lists suggestions and Confirm still raises a fault case, but Dismiss is disabled with a notice because it could not be remembered.

### Price quotes for the Price Glossary (21 December 2026)

Run `20261221_price_quotes.sql` once (any time after 0041). Pending owner action: not run by the agent. Until then Purchasing > Price Glossary shows approved and paid request prices only. After running it, load the curated quotes with `python tools/import_price_quotes.py <json file>`.

### Minimum paid days for rented dozers (21 December 2026)

Run `20261221_rental_minimum_days.sql` once (any time after 0041). Pending owner action: not run by the agent. Then set the minimum for the dozers it applies to, for example `update public.inventory set rental_minimum_days = 5 where owner_name = 'WeeWood Ltd';`. Until then Rental Statements behaves as before.

### Road Grading operation type (24 December 2026)

Run `20261224_road_grading_operation_type.sql` once (any time after 0041). Pending owner action: not run by the agent. Until then the ERP offers Road Grading but the database refuses to save it, so do not log grading work first. After running, the agent adds the Vetrinox grading rate (NGN 500,000 per KM) to Contract Rate History.
