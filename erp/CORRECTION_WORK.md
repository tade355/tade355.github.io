# Correction work

Choose **Corrections (hrs)** in Daily Operations, including additional activity lines. Allocate the actual hours as part of the day's total. The correction line does not request output area and saves zero new quantity.

Corrections retain working diesel consumption, rental charges and eligible operator work hours under the existing rules. They contribute no new hectares or provisional production revenue. Mixed clearing/correction days count the clearing area once while retaining all recorded hours and costs.

Historical correction rows can retain their originally entered quantities. Production and provisional-revenue calculations ignore those quantities; historical source records and actual invoices/payments are not rewritten by this change. Personal work views and activity summaries show correction hours. No database migration is required because the existing database activity value is still `Corrections`.

After deployment, reload the application to load the new release. Refresh Data alone reloads records and does not replace already loaded JavaScript modules.
