# Diesel Statement

Resource Management > Diesel > Diesel Statement provides a date-range report
for one or more permitted dozers, including historical and demobilised assets.
The six default columns are Date, Opening Diesel, Supplied / Drilled, Hours
Worked, Diesel Used, and Closing Diesel. Users may select/reorder optional
columns and save only that column preference under their own employee ID.

Generate preview, Print, Download PDF, Download HTML and Download Excel use the
same model and all loaded records. Paging the preview never restricts exports.
Print/HTML repeat table headings. The PDF is a paginated PDF-LIB document, not a
screenshot. Excel has one visible sheet per dozer and a summary, with an
inspectable hidden calculation-basis sheet containing numeric drivers. Editing
the displayed hours or net supply updates Excel formulas. Unselected remarks,
people and physical readings are not copied to the calculation-basis sheet.

Opening includes net supplied/drilled fuel and explicit approved corrections;
closing is opening less recorded usage. Confirmed supply wins over provisional
legacy proposals. Superseded/non-tank issues are excluded, direct transfers have
one donor and one recipient effect, and maintenance/tank-loss movements remain
identified. Multi-activity fuel is counted once. Historical evidence before the
selected period establishes the carry-forward; changing the visible dates does
not start the tank at zero. An unknown balance stays blank until evidence exists.

The statement traces movements without inventing deductions to match an
unexplained saved ERP opening/closing. Such gaps are flagged alongside the saved
figure; measured tank readings remain separate and never reset expected fuel.
Approved overrides remain visible with reasons. Missing work reports are not
evidence of zero actual consumption, and variances are not findings of theft.

Access uses the existing Admin/Accounts/Supervisor project scope. Projects are
historical reporting choices, so inactive projects remain available when
permitted. Export rechecks access and collection completeness. The report is
read-only: no SQL setup or changes to diesel, operations, payroll or balances.

Validation: dieselStatement.test.js and tools/diesel_statement_smoke.cjs.
