# Rental vendor balances

Under Resource Management → Rent Payments → Rental Statements, a negative balance is a debit: Emagrims owes the vendor. A positive balance is a credit: the vendor holds Emagrims' advance or owes Emagrims. Zero is settled. Screen, CSV, PDF and HTML balances follow this convention. Rental accruals and recorded payment amounts remain unchanged.

The vendor summary combines allocated dozer rental balances with separately recorded vendor credit, once. The latter remains distinct from paid rental days. Selecting individual dozers excludes unassigned vendor credit and states that limitation. Period openings carry earlier credit forward. Credit held by one vendor never settles another vendor's balance.

`dozer_vendor_credits` links each separate credit to cash already recorded against a fund request. The statement checks that dozer allocations plus reserved vendor credit do not exceed that request's paid amount. A conflict blocks export for review. Rental allocation screens exclude reserved vendor credit from the amount available and refresh it before saving. Converting a vendor reserve into machine days requires a documented administrative reallocation; the current screen does not spend those reserves.

The optional generic setup is `supabase/20261214_dozer_vendor_credits.sql`. No money is inserted by that migration. If the table already exists from an owner-authorized reconciliation, the display needs no additional SQL. A missing optional table is explicitly labelled as allocated-dozer balances only. Failed data loads continue to block reports through normal complete-data checks. Vendor credit reads are restricted to Admin and Accounts by RLS; this UI adds no write permissions.

Verification: rental statement/allocation unit tests, store integration tests, and rental statement, payment-split and owner-message phone/desktop smoke checks. All report calculations continue to use full collections, independently of displayed table pages.
