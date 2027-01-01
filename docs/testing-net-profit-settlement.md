# Net Profit settlement testing guide

## What this feature does

Each department has a system-managed **Net Profit** party account. Its displayed balance is the department's currently calculated P&L net profit plus the account's net settlement movements. P&L changes are reflected automatically when the account balance is read; no separate balance reset or settlement is needed. A negative department net profit is shown as a negative account balance.

The account appears as a read-only party in the Parties page and has its own statement. Department report pages show the account's current balance, the P&L baseline, and the settlement adjustment separately; the report's calculated P&L figure remains available as-is.

Admins can select the account as either side of the existing party settlement. A settlement reduces the first (payable/from) account and increases the second (receivable/to) account by the same amount. The settlement is recorded in the normal settlement history and department ledger, and those transfers are added to the calculated P&L balance.

Selecting Net Profit as the first account reduces the Net Profit balance. Selecting it as the second account increases the Net Profit balance. This account is separate for each department.

## Automated verification

From `4_Head_poltary_system`:

```powershell
npm test -- --runInBand src/modules/parties/parties.service.spec.ts src/modules/parties/statement-adjustment.spec.ts src/modules/parties/party-balance-signs.spec.ts
npm run build
```

From `4Head_frontend`:

```powershell
npm test -- --run src/features/parties/components/PartySettlementDialog.test.tsx
npm run build
```

## Local setup

1. Start PostgreSQL and configure the backend `.env` as usual.
2. From `4_Head_poltary_system`, run `npm run migration:run`. This adds the party type and creates an account for each existing department.
3. Start the backend, then start the frontend from `4Head_frontend` using the project's normal local command (`npm run dev`).
4. Sign in with an admin account and open the party settlement page for a department.

The department seed also ensures its Net Profit account exists. Do not run database reset commands against a database containing data you need to keep.

## Manual test cases

Use an existing department and two ordinary parties linked to that department. Record their starting balances, along with the department's P&L net profit and Net Profit account balance. The Net Profit account should equal P&L net profit plus its prior settlement movements.

### Transfer out of Net Profit

1. Create a settlement with **Net Profit** as the first/from party and an ordinary party as the second/to party.
2. Enter an amount such as `100` and save.
3. Confirm Net Profit decreases by `100` from its P&L-derived starting balance, and the selected party increases by `100` in that department's balances and statements.
4. Confirm one ordinary settlement record appears in settlement history, with no cash or bank payment created.

### Transfer into Net Profit

1. Create a settlement with an ordinary party as the first/from party and **Net Profit** as the second/to party.
2. Enter an amount such as `40` and save.
3. Confirm the ordinary party decreases by `40` and Net Profit increases by `40` above its P&L-derived starting balance.

### P&L synchronization

1. For each department, note the Net Profit shown in its P&L report.
2. Open the settlement dialog for that department and search for Net Profit.
3. Confirm its displayed balance equals the department P&L net profit plus any prior Net Profit settlement movements. A loss should appear as a negative balance.
4. Change a transaction that affects that department's P&L and reload the dialog. Confirm the account balance reflects the updated P&L while prior settlement movements remain included.
5. Open the Net Profit party statement. Confirm it shows dated daily P&L entries mixed in date order with party settlement entries, and that the final running/closing balance matches the Net Profit account shown on the department report.

### Edit and reverse

1. Edit one of the settlements and change its amount. Confirm both party balances reflect the revised amount and direction.
2. Reverse or delete the settlement using the existing settlement controls. Confirm both balances return to their values before that settlement.

### Department isolation and account protections

1. Open settlement for another department. Confirm its Net Profit account is a separate entry with its own balance.
2. Confirm Net Profit is offered in the settlement party selectors, but is not offered as an ordinary party for cash/payment recording or editable as a regular party.
3. Attempt an API settlement pairing parties from different departments. It should be rejected and neither balance should change.

## Expected behavior

- Settlement amounts must be positive and the two selected accounts must be different.
- First/from party balance changes by `-amount`; second/to party changes by `+amount`.
- Settlements use the existing settlement history and ledger entries, so editing or reversing them updates both sides.
- The account is per department and is reserved for settlement transfers. Ordinary direct payments and manual balance adjustments against it are blocked.
