# Maintenance jobs and dozer history

## One-time setup
Run [the SQL migration](supabase/20261201_maintenance_job_links.sql) in the production Supabase SQL Editor.
Both verification values at the end must be true. Refresh the ERP, then use Refresh history.
The script is repeatable. It does not purchase, pay, issue stock, create an expense, reclassify historical records, or change existing source access policies.

## Daily use
1. Open Fleet & Assets → Maintenance Jobs & History (Admin/Accounts).
2. Create a job or open an existing maintenance log. Its MNT reference is the job number.
3. Link existing request lines, purchase orders, parts issues, oil/consumable issues and supporting logs.
4. For shared requests, allocate the original line amount/quantity between the separate dozer jobs. The combined allocations cannot exceed the source.
5. Record receipt separately from installation. A paid request is not proof of either. For physical stock issues use the existing Parts & Supplies or Consumables form; linking does not issue stock a second time.
6. Update the linked issue to Installed / used with its quantity, event date and confirmation notes.
7. Confirm completed work, mechanic/vendor and actual completion date. Engine service also needs hour-meter and next-service readings.

## Reconciliation
Review the unlinked queue and same-dozer candidates. Suggestions are not automatic matches.
Unassigned stock issues must be corrected in their original form before linking to a dozer.
If a source amount, quantity, description, date or dozer changes, its old link is flagged. Review, unlink with a reason and create a reviewed replacement. Nothing is silently reassigned.
Unlinking retains the source and the link audit. A job with evidence cannot be deleted or moved to another dozer without resolving its references.

## Costs and history
Requests, purchase orders and stock issues may describe the same cost. Their reference values are not added together.
The existing maintenance expense report uses reviewed request/expense allocations by dozer; it does not add PO or issue values again.
Unallocated remainders stay visible. Missing or changed source references do not silently reallocate reporting costs.
Engine-service intervals use the actual completion date when recorded, with the original log date as a legacy fallback.
Historical records need review; this migration does not claim they are all reconciled.

## Verification
Automated checks exercise the SQL twice in a temporary PostgreSQL database and verify access, audit, completion, allocations, source-change warnings and preservation of original records. Production setup is a separate manual action.
