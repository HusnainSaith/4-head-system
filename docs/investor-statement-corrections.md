# Investor statement corrections — desktop 1.0.33

Owner/admin users can Update or Delete each transaction in Investor Accounts.
Update preloads action, department, date, amount, farm, payment method and account,
bank reference, reference and notes. Delete requires confirmation.

Both routes lock the investor and selected active transaction in a serializable
transaction. They reverse its source journal and soft-delete the original account
transaction. Update then validates and posts a replacement using the same manager.
Any failure rolls back the whole operation. Archived records and reversal entries
retain the audit trail; subsequent statements derive corrected running balances.
Repeated requests for archived transactions and cross-investor requests are rejected.

Only owner/admin can call PATCH or DELETE on
`/investors/:id/transactions/:transactionId`. Existing account creation/transaction
permissions are unchanged. Client mutations invalidate investor, party, cash/bank,
department and profit report caches.

Verification uses local isolated journals and mocked frontend APIs, including all
five transaction actions, legacy deposit/refund types, amount/date/department edits,
cash-to-bank changes, farm effects, profit reversal, rollback and role restrictions.
Desktop database access is limited to read-only table fingerprints before and after.
No schema migration, seed, history rewrite, or test transaction runs on desktop data.
