# Manual investor profit

Implementation plan:
1. Post new manual profit as a department operating expense and credit the investor account.
2. Include those ledger-only expenses in department report paths that otherwise total expense records.
3. Refresh cached profit reports after investor transactions.
4. Test profit, party balance, date/department boundaries, and subsequent cash payment without a second expense.
5. Build and install application code only; compare all live database records before and after.

Implemented behavior: select an investor, choose **Add manual profit**, enter the department, amount and transaction date, then save. For 10,000, department net profit decreases by 10,000, the investor/party balance increases by 10,000, and cash stays unchanged. A later **Pay / investor receives amount** reduces their balance and cash/bank without another profit deduction.

The existing operating-expense account is reused, so no schema or chart-of-accounts migration is needed. The investor-capital transaction identifies this as manual profit. Department reports recognize both new operating-expense postings and legacy retained-earnings postings for manual profit. Ledger-based reports add only the legacy portion to their normal operating expenses, avoiding double counting. This also handles transactions saved before the backend was restarted. Monthly percentage allocation and manual loss behavior are unchanged.

Tests use an isolated in-memory journal, never live mutations. Live checks use read-only PostgreSQL sessions. Restart the desktop app to load the installed backend update. Historical transactions are not reposted or modified; manual profit is classified when reports are read.
