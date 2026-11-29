# Fund request signatures A and B

B is the COO recommendation (EMP-26); A is the CEO approval (EMP-28). There is no amount threshold. Accounts may pay after either a current B recommendation or A approval. A hold or cancellation blocks the remaining balance immediately. Existing completed payments remain in the ledger. CEO may validate after payment without modifying paid requests.

The approval inbox provides **Awaiting my signature** and **All signatures and payment statuses**. The request list and Accounts payment cards display both signatures. Both approvers receive in-app notifications when a signature, hold, cancellation or correction is recorded. Signature history includes the actor, time, note and authorized amount.

## Production activation

1. Deploy the client changes in PR #93. Until setup is applied, the existing approval workflow continues, with an A/B setup-pending message.
2. In the Emagrims Supabase project SQL Editor, run the complete `20261129_ab_fund_request_signatures.sql` file. It is transactional and can be rerun. Do not run the synthetic files under `tools/ab-signatures` in production.
3. Refresh the ERP. Under Fund Requests > Approvals, verify B/A controls. In Accounts > Request Payments, verify authorized requests and CEO holds.

Historical approvals are preserved as **Legacy** authorizations, with A validation pending. No previous request or payment is deleted. This migration does not change payroll or leave approvals. It changes the existing fund-request guard only to permit dated partial-payment updates; ledger and signature guards enforce the amounts.

## Corrections

Use **Return for correction** on an unpaid request, enter a reason, edit it, then obtain new authorization. Both signatures are cleared and the earlier events remain in history. Once any payment exists, reopening is blocked; a documented financial correction is needed. A CEO hold may be used while investigating.

## Database enforcement

Direct browser writes to signatures and payment history are revoked. Payment triggers also protect older save functions. Request and signature rows are locked while deciding or recording payments; the authorized balance is checked in the same transaction. An idempotency token prevents a retried payment submission creating another payment. Material changes invalidate the content hash and signed line items are locked.

## Validation

The A/B authorization integration workflow runs the application test suite, syntax checks and disposable Postgres tests. Production transaction behavior still needs verification in the signed-in ERP after applying the setup; a deployed SQL file alone does not activate database rules.
