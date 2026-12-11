# My Work Today

Fresh sign-ins and empty routes open My Work Today. Existing bookmarked or restored routes continue to work. The home icon and Overview navigation provide a permanent way back.

All roles see their own assigned actions, overdue first, and their own request feedback. Requests waiting on someone else appear separately so they are not confused with personal tasks.

- COO: B recommendations, changed signed requests, outstanding authorized payments and project reporting checks.
- CEO: A approvals and validation, including B-authorized transactions already paid, plus project checks.
- Accounts: authorized outstanding payments. Held, stale, rejected and fully paid requests are excluded.
- Supervisors: reporting, diesel confirmation and site-count checks for their permitted projects, plus allowance-request and preparation links.
- HR: pending leave decisions, recruitment reviews and allowance-request shortcuts.
- Maintenance: unresolved cases, safety concerns first, with machine status and repair links.
- Operators: their permitted dozer concerns, personal work and pay links. Operators cannot request allowance claims.
- Other staff: personal assigned actions, own requests, pay, leave and training.

Home does not grant permissions or execute decisions. Links use the existing route guards; financial and personal projections retain existing server access controls. Missing data and unavailable signature/issue services show unavailable counts instead of zero. Project reporting entries are pending checks, not automatically overdue obligations. Counts are per queue and are not summed into a misleading overall total.

No new SQL is required. Existing Action Center, A/B signatures, recruitment and machine-reporting setup still applies. Refresh my work reloads role-relevant records.

Gladness (EMP-35, with Accounts/Admin access) has an Operator allowance cross-check panel with statement, saved work and Request checked allowance links. The review page remains read-only and links to the existing allowance-cycle request form. Run `20261211_gladness_allowance_requester.sql` to activate her server permission. The form requires explicit confirmation of reviewed hours, earnings, payments and balances. Existing atomic period reservations, version checks, unpaid B/F handling and submission tokens prevent repeat claims. Legacy unresolved requests block submission for Accounts review. Operators still cannot request their own allowances. No new approval or payment authority is granted.
