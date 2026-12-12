# Messages: work chat and availability

Messages uses a searchable conversation list, unread filtering, private/project chats, date separators, read-eye indicators, status labels and a responsive composer. Ctrl+Enter sends; Enter adds a new line. ERP record links keep their existing permissions.

## One manual setup step

Run `supabase/20261212_message_presence.sql` in Supabase SQL Editor, after the existing `20261211_private_messages.sql`. The final query should show both function signatures. This migration has been prepared, not applied by Codex. Refresh the ERP afterwards. No existing messages, financial records, balances or permissions are rewritten.

Until that setup is complete, existing chats and saved read receipts continue to work. Presence and typing show as unavailable, not as fabricated online states.

## Behaviour

- Available, Busy, Do not disturb, Away and Appear offline are availability indicators. Existing ERP operational-alert rules remain unchanged.
- Automatic Away applies after five minutes without interaction or while the ERP tab is hidden/unfocused. A browser heartbeat runs every 25 seconds. No fresh session for 75 seconds means Offline.
- Every browser page has an independent session. Closing one tab does not force another device offline. A manually chosen status is shared between the person's sessions.
- Only the active conversation receives typing metadata; the draft text is never sent. Typing clears when the user sends, empties the composer, leaves the field/conversation, or after a short timeout. Server expiry is six seconds.
- The open, visible chat checks updates about every three seconds. The inbox checks every ten seconds. Hidden tabs pause chat polling.
- An eye means another participant's recorded read sequence covers that message. Project chats show the reader count. Hidden conversations or messages above the current scroll position are not marked read.
- Failed sends keep the draft and retry with the original UUID, preserving the existing idempotent-send safeguard.

## Validation

`node --test erp/js/*.test.js` plus `tools/messages_presence_smoke.cjs`: phone/desktop, light/dark, read sequences, typing and status updates, failed-send retries, hidden-phone unread protection and missing-migration fallback. Browser checks use synthetic data and mocked Supabase requests only.
