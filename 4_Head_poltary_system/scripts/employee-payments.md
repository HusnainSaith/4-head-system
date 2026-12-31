# Unified employee account

Local source changes only; the installed desktop app is not updated.

Run npm run migration:run in 4_Head_poltary_system. The new UnifyEmployeeAccountHistory migration creates missing accounts for active employees with departments and links existing salary, confirmed advance and withdrawal postings. It changes only ledger party references, never amounts or cash. Historical payroll offset allocations are retained for compatibility; the superseded offset helper was removed.

New employee records receive an account automatically. Advance confirmation creates a missing account for older records and links their history. Enable Pay / Receive remains available as a repair path. Salary credits, confirmed advances, salary withdrawals and party pay/receive entries then share one statement. Pending advances have no financial effect.

Salary availability is capped by the net employee account balance and remaining earned salary, with oldest months withdrawable first. Example: salary credits 65000 minus a confirmed advance 50000 leaves 15000. When the employee has no earned salary, payments create a receivable; later salary credits reduce it. Returned money restores availability up to earned salary; any excess is a party payable. Advance edits, refunds, salary cancellation and withdrawal reversal update the same balance. Read requests never rewrite financial records.

The salary book shows salary credited, salary applied against advances/payments, actual salary withdrawals and available balance. Per-month availability agrees with the summary. Bonuses remain supported through payroll. A bonus added to an existing payroll is posted to the linked account immediately; older unposted bonuses retain the existing safe accrual workflow. Legacy optional advance recovery remains supported and is not counted twice. Enter each actual payment once, through Advances, salary withdrawal or Pay / Receive.

Employee rows serialize payroll, advance confirmation/correction, withdrawals and linked party payments to prevent concurrent over-withdrawal. Cash changes once for each actual disbursement or return.

Backend checks:

    npm test -- --runInBand src/modules/employees src/modules/parties src/modules/ledger
    npm run build

Frontend checks:

    npm test -- src/features/employees src/features/parties
    npm run build

API/database regression from repository root:

    node 4_Head_poltary_system/scripts/verify-employee-payments.cjs

The integration script uses only a disposable copy at qa-artifacts/employee-payments-test. It requires the stopped QA fixture qa-artifacts/brokerage-1.0.28-clone-final/postgres-data, the built backend and bundled PostgreSQL. Test ports are 55738/55739. Results are saved in qa-artifacts/employee-payments-test/result.json; processes are shut down after the run.

Employee registration reuses the account with the same registered user ID, including an older shop-owner account. New accounts store that user ID. The ReuseRegisteredEmployeeAccounts migration consolidates verified duplicate identities into the original account, preserves financial entries and archives the duplicate. Names alone never establish identity. Registration and account creation lock the user row; the employee-user unique index prevents concurrent duplicate accounts. Consolidated financial histories cannot be automatically split back by a down migration.
