# Loading and responsiveness

The app previously started a refresh of every collection and blocked every non-home route on the slowest result. Unrelated attachment-bearing content therefore delayed work pages. Financial record de-duplication was also repeated on each store read, and release-wide module addresses invalidated unchanged JavaScript after every deployment.

## Data readiness

Startup verifies the signed-in employee, paints the shell, and loads the selected page's data contract. Home, Daily Operations, Fund Requests and the initial Diesel workspace do not fetch training or notice-board attachments. Secondary tabs fetch their own complete requirements before rendering. Source-derived contracts include static helpers, declared context sources, reversible duplicate markers and lazy tab boundaries. Unknown modules fall back to the complete collection set. Backups always require all collections.

`tools/page_data_requirements.cjs` generates `js/dataRequirements.js`. Regenerate contracts and file-address hashes with the existing release command: `node tools/version_modules.cjs <release-name>`. Tests compare the generated contracts with source and with the actual store collection list; adding a table or dependency cannot silently leave a truncated backup contract.

`ensureCollections(keys)` shares ongoing reads and checks every required collection. The queue allows four collection downloads at once and gives page navigation priority. Each collection commits only after every server page succeeds. A failed read preserves the last snapshot but marks it unusable for reports. Refreshing an already visited page refreshes loaded collections; it does not download unused modules' records. Loading progress and page-level retry are visible.

Global `assertComplete()` remains the full-backup guard. Reports with narrower contracts use `assertComplete(keys)`. Presentation paging does not limit downloaded history, balances, calculations or exports. Search and Ask the ERP explicitly load their own sources before answering; optional reference content is loaded when requested.

## Safe refreshes and connection failures

Collection revisions detect a save or explicit fresh-read request while an older read is in flight. Such a read repeats before it can commit over newer records. Repeated changes fail closed rather than presenting a mixed result. Failed loads can be retried without keeping a stuck queue entry.

Read/auth fetches time out after 25 seconds. The two read-only field/operational RPCs have the same bound. Financial writes receive no added automatic abort or retry, avoiding duplicate submissions after an uncertain server outcome. Existing server version, permission and financial guards remain in place.

`store.getHealth()` exposes collection read durations, record counts and errors for diagnosis; it contains no record contents. Financial and diesel visibility filters are memoized only for the current source-array/supersession snapshot and invalidate when that snapshot changes. No persistent money cache was introduced.

## Code delivery

Module URLs use each file's content hash, so unchanged code keeps its cache address across releases. The import map is installed before static core preloads, which remove sequential startup import round trips. Notifications, messaging, push and activity/sync feature code starts after the first paint rather than delaying the entry module graph. Feature views remain lazy.

## Regression checks

- `npm test`, including profit/dashboard fixture calculations, generated contracts, refresh/save races, complete pagination, timeout cancellation and reserved-credit safeguards.
- `tools/scoped_loading_smoke.cjs`: real app boot with synthetic 2,001-row operations, two slow attachment sources, required failure/retry, full backup and navigation races. On the controlled slow-content workload, Fund Requests opened in roughly 1.4–1.9 seconds versus 6.1 seconds for the earlier global barrier. These are test timings, not a guarantee for live connections.
- `tools/startup_readiness_smoke.cjs`: identity loading, signed-out isolation, early home, required-page waiting and retry behavior.
- `tools/smoke_test.cjs`: all 28 accessible routes and their tabs at phone/desktop widths.
- `tools/page_switch_performance_smoke.cjs` and `tools/all_pages_performance_smoke.cjs`: complete totals, all-row CSV/printing, source integrity, local filters and stale-tab protection in both themes.

Direct-view fixture smokes supply their own known dataset and stub readiness; full-app boot tests exercise actual collection loading and readiness. No database migration or live financial data correction is part of this release.
