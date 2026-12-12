# Compact layout throughout the ERP

Shared table registers now use compact spacing, aligned numeric headings and figures, and essential columns by default. Wide registers retain supporting fields under View details, including a visible Remarks indicator. Full source columns remain in CSV exports.

Separately built tables receive matching spacing and labelled phone cards through the existing view lifecycle. Editable controls are retained in place. A Table view button allows comparison; tables with merged cells keep their matrix layout and scroll inside their container. Long supporting text can expand without making every row tall. Request History and payment/approval cards retain their dedicated layouts.

Status labels wrap at word boundaries. Phone summaries use two columns. Sorting, permissions, saved records and calculation rules are unchanged.

Verification: Node test suite; universal_tables_smoke.cjs at 390/768/1440 px in both themes, including complete CSV exports, modal tables, dynamic rows, merged-cell fallback and preserved editable controls; Request History and payment queue regression checks.
