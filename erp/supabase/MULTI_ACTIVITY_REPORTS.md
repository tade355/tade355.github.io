# One report, several activities

Run `20261212_multi_activity_reports.sql` once in Supabase SQL Editor, then refresh the ERP. The existing single-activity form continues to save before setup; adding another activity requires the setup.

In **Daily Operations → Log Daily Report**:

1. Choose the date, project, dozer, operator and supervisor once.
2. Enter the shift times and total hours as reported by the manager.
3. Choose the first activity. Use **+ Add activity** for another activity, with its hours and output. Activity hours must equal total hours. Trekking output is its hours.
4. Enter diesel supplied and the actual closing tank reading once, then **Log Report**.

Example: 3 hours trekking and 5 hours Phase 1 clearing = 8 total hours. With default rates, fuel used is 60 + 125 = 185 litres. Configured machine rates still apply.

The list displays one report with its activity breakdown. Editing opens all its activities together. Saving or deleting is atomic and checks every original activity version. A failed line rolls back the entire transaction. Refresh after a lost connection before retrying: the same report identifier cannot create another copy.

Only the activity records enter financial calculations; there is no extra stored totals record. Existing daily rental and operator allowance rules continue to aggregate hours across activities, including their current trekking eligibility rules. Private Business amounts are allocated across activities, never repeated. This form uses one Office/Business basis per report; a mixed Office/Business day still needs separate reports so private work is not misclassified.

Confirmed supply is applied once by the existing diesel chain. Manager-reported supply stays provisional until confirmed; it is not a second stock movement. Only the final activity holds the physical closing reading, and only one activity holds attachments and the shared notes. All activity rows retain the report's actual shift times; their sequence is used for ordering, without inventing per-activity clock readings.

Existing reports retain their IDs and remain readable. Editing a historical single report can convert it into a grouped report while preserving its original activity ID. Existing RLS, diesel safeguards, audit trails and downstream foreign keys remain in force. Database permissions are not broadened.

Validation: `npm test`, `tools/multi_activity_smoke.cjs` (Playwright), and `tools/multi_activity_db_test.cjs` (PGlite with the real save and diesel-rebuild functions).
