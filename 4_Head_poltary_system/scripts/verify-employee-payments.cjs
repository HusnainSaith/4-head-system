// Integration workflow against an isolated copy of an existing QA database only.
const fs = require('fs'),
  path = require('path'),
  crypto = require('crypto'),
  assert = require('assert/strict'),
  { execFileSync, fork } = require('child_process');
const { Client } = require('../node_modules/pg'),
  jwt = require('../node_modules/jsonwebtoken');
const root = path.resolve(__dirname, '../..'),
  sandbox = path.join(root, 'qa-artifacts/employee-payments-test'),
  data = path.join(sandbox, 'postgres-data');
const pgctl = path.join(
  root,
  'desktop/node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe',
);
const password = crypto
  .createHash('sha256')
  .update(path.join(process.env.APPDATA, '4head-desktop') + ':4head-local-db')
  .digest('hex');
let client,
  child,
  started = false;
const checks = [];
(async () => {
  if (!fs.existsSync(data)) {
    const source = path.join(
      root,
      'qa-artifacts/brokerage-1.0.28-clone-final/postgres-data',
    );
    assert(
      !fs.existsSync(path.join(source, 'postmaster.pid')),
      'QA source must be stopped',
    );
    fs.mkdirSync(sandbox, { recursive: true });
    fs.cpSync(source, data, { recursive: true });
  }
  execFileSync(
    pgctl,
    [
      '-D',
      data,
      '-l',
      path.join(sandbox, 'postgres.log'),
      '-o',
      '-p 55738 -h 127.0.0.1',
      '-w',
      'start',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  started = true;
  client = new Client({
    host: '127.0.0.1',
    port: 55738,
    user: 'postgres',
    password,
    database: '4head_local',
  });
  await client.connect();
  const migration =
    new (require('../dist/migrations/1791200000000-LinkEmployeePaymentParties').LinkEmployeePaymentParties1791200000000)();
  if (
    !(
      await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name='employees' AND column_name='party_id'",
      )
    ).rowCount
  ) {
    await client.query('BEGIN');
    try {
      await migration.up({ query: (sql) => client.query(sql) });
      await migration.down({ query: (sql) => client.query(sql) });
      await migration.up({ query: (sql) => client.query(sql) });
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  }
  const offsetMigration =
    new (require('../dist/migrations/1791300000000-AddEmployeeSalaryOffset').AddEmployeeSalaryOffset1791300000000)();
  if (
    !(
      await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name='salary_runs' AND column_name='party_offset_amount'",
      )
    ).rowCount
  ) {
    await client.query('BEGIN');
    try {
      await offsetMigration.up({ query: (sql) => client.query(sql) });
      await offsetMigration.down({ query: (sql) => client.query(sql) });
      await offsetMigration.up({ query: (sql) => client.query(sql) });
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  }
  checks.push(
    'Payment account and salary offset migrations available (up/down/up on first run)',
  );
  const historyMigration =
    new (require('../dist/migrations/1791400000000-UnifyEmployeeAccountHistory').UnifyEmployeeAccountHistory1791400000000)();
  await historyMigration.up({
    query: (sql, params) => client.query(sql, params),
  });
  checks.push(
    'Existing linked employee history is backfilled idempotently without new financial entries',
  );
  const identityMigration =
    new (require('../dist/migrations/1791500000000-ReuseRegisteredEmployeeAccounts').ReuseRegisteredEmployeeAccounts1791500000000)();
  await client.query('BEGIN');
  try {
    await identityMigration.up({
      query: async (sql, params) => (await client.query(sql, params)).rows,
    });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  const owner = (
    await client.query(
      "SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(r.name)='owner' AND u.deleted_at IS NULL LIMIT 1",
    )
  ).rows[0];
  const secret = crypto.randomBytes(48).toString('hex'),
    token = jwt.sign({ sub: owner.id }, secret, { expiresIn: '30m' });
  child = fork(path.join(root, '4_Head_poltary_system/dist/src/main.js'), [], {
    cwd: path.join(root, '4_Head_poltary_system'),
    env: {
      ...process.env,
      DB_HOST: '127.0.0.1',
      DB_PORT: '55738',
      DB_USERNAME: 'postgres',
      DB_PASSWORD: password,
      DB_DATABASE: '4head_local',
      DB_NAME: '4head_local',
      JWT_SECRET: secret,
      PORT: '55739',
      NODE_ENV: 'test',
      DESKTOP_AUTO_MIGRATE: 'false',
      DESKTOP_SCHEMA_UPGRADE: 'false',
      DESKTOP_AUTO_SEED: 'false',
      NOTIFICATION_ENABLED: 'false',
      DISABLE_EMAIL_DELIVERY: 'true',
      TYPEORM_LOGGING: 'false',
      UPLOAD_DIR: path.join(sandbox, 'uploads'),
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Backend timeout')), 45000);
    child.stdout.on('data', (d) => {
      fs.appendFileSync(path.join(sandbox, 'backend.log'), d);
      if (String(d).includes('Application is running on:')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (d) =>
      fs.appendFileSync(path.join(sandbox, 'backend.log'), d),
    );
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(Error('Backend exited ' + code));
    });
  });
  const req = async (method, route, body, status = 200, auth = token) => {
    const r = await fetch('http://127.0.0.1:55739' + route, {
      method,
      headers: {
        Authorization: 'Bearer ' + auth,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const result = await r.json();
    assert.equal(
      r.status,
      status,
      method + ' ' + route + ': ' + JSON.stringify(result),
    );
    return result.data;
  };
  const payrollTables = [
    'salary_runs',
    'employee_salary_withdrawals',
    'employee_salary_withdrawal_allocations',
    'employee_advances',
    'employee_bonuses',
  ];
  const snapshot = async () => {
    const s = {};
    for (const t of payrollTables)
      s[t] = (await client.query('SELECT * FROM ' + t + ' ORDER BY id')).rows;
    return s;
  };
  const before = await snapshot();
  const dep = (
    await client.query(
      'SELECT id FROM departments WHERE deleted_at IS NULL LIMIT 1',
    )
  ).rows[0].id;
  // New test-only employee; no pre-existing worker or party is modified.
  const id = crypto.randomUUID();
  await client.query(
    "INSERT INTO employees(id,full_name,designation,base_salary,joining_date,department_id,is_active) VALUES($1,'QA Payment Worker','QA',12345,'2026-11-01',$2,true)",
    [id, dep],
  );
  const [a, b] = await Promise.all([
    req('POST', '/employees/' + id + '/payment-account', undefined, 201),
    req('POST', '/employees/' + id + '/payment-account', undefined, 201),
  ]);
  assert.equal(a.partyId, b.partyId);
  const partyId = a.partyId;
  assert.equal((await req('GET', '/employees/' + id)).partyId, partyId);
  assert.equal((await req('GET', '/parties/' + partyId)).partyType, 'employee');
  checks.push(
    'Concurrent account enabling produces one stable link; employee and party reload correctly',
  );
  const cash = (
      await client.query(
        "SELECT id FROM cash_accounts WHERE account_name='Admin Cash Drawer' AND is_shared=true AND is_active=true AND deleted_at IS NULL LIMIT 1",
      )
    ).rows[0].id,
    bank = crypto.randomUUID();
  await client.query(
    "UPDATE cash_accounts SET is_active=false WHERE account_name='Admin Cash Drawer' AND id<>$1",
    [cash],
  );
  await client.query(
    'UPDATE cash_accounts SET opening_balance=100000000 WHERE id=$1',
    [cash],
  );
  await client.query(
    "INSERT INTO bank_accounts(id,bank_name,account_title,opening_balance,is_active) VALUES($1,'QA Bank','QA',100000,true)",
    [bank],
  );
  const balance = async () =>
    Number(
      (await req('GET', '/parties/' + partyId + '/statement')).closingBalance,
    );
  const payment = async (direction, amount, method = 'cash', status = 201) =>
    req(
      'POST',
      '/parties/' + partyId + '/payments',
      {
        direction,
        amount,
        paymentDate: '2026-11-04',
        paymentMethod: method,
        ...(method === 'cash'
          ? { cashAccountId: cash }
          : {
              bankAccountId: bank,
              bankTransactionMethod: 'app',
              appReference: 'QA',
            }),
      },
      status,
    );
  assert.equal(await balance(), 0);
  const p1 = await payment('paid', 5000);
  assert.equal(await balance(), -5000);
  const p2 = await payment('received', 2000);
  assert.equal(await balance(), -3000);
  await payment('received', 4000, 'bank');
  assert.equal(await balance(), 1000);
  await payment('paid', 1500, 'bank');
  assert.equal(await balance(), -500);
  checks.push(
    'Cash and bank pay/receive, partial return, over-receipt and crossing zero reconcile',
  );
  await req('PATCH', '/parties/' + partyId + '/payments/' + p1.id, {
    amount: 5500,
  });
  assert.equal(await balance(), -1000);
  await req('DELETE', '/parties/' + partyId + '/payments/' + p2.id);
  assert.equal(await balance(), -3000);
  checks.push(
    'Payment edits and deletion/reversal recalculate the employee balance',
  );
  const count = (
    await client.query(
      'SELECT count(*) FROM party_payments WHERE party_id=$1',
      [partyId],
    )
  ).rows[0].count;
  for (const amount of [0, -10, 0.001])
    await payment('paid', amount, 'cash', 400);
  assert.equal(await balance(), -3000);
  assert.equal(
    (
      await client.query(
        'SELECT count(*) FROM party_payments WHERE party_id=$1',
        [partyId],
      )
    ).rows[0].count,
    count,
  );
  checks.push('Invalid amounts leave payment records and balance unchanged');
  const statement = await req(
    'GET',
    '/parties/' +
      partyId +
      '/statement?startDate=2026-11-04&endDate=2026-11-04',
  );
  assert(statement.entries.length > 0);
  const empty = await req(
    'GET',
    '/parties/' +
      partyId +
      '/statement?startDate=2099-01-01&endDate=2099-01-02',
  );
  assert.equal(empty.entries.length, 0);
  checks.push('Inclusive date filtering and empty period');
  const cheque = await req(
    'POST',
    '/parties/' + partyId + '/payments',
    {
      direction: 'received',
      amount: 100,
      paymentDate: '2026-11-04',
      paymentMethod: 'bank',
      bankAccountId: bank,
      bankTransactionMethod: 'cheque',
      chequeNumber: 'QA-001',
    },
    201,
  );
  assert.equal(await balance(), -2900);
  await req('PATCH', '/parties/' + partyId + '/payments/' + cheque.id, {
    direction: 'paid',
    amount: 200,
    paymentMethod: 'cash',
    cashAccountId: cash,
  });
  assert.equal(await balance(), -3200);
  await req('DELETE', '/parties/' + partyId + '/payments/' + cheque.id);
  assert.equal(await balance(), -3000);
  const otherDep = (
    await client.query(
      'SELECT id FROM departments WHERE id<>$1 AND deleted_at IS NULL LIMIT 1',
      [dep],
    )
  ).rows[0];
  if (otherDep)
    await req(
      'POST',
      '/parties/' + partyId + '/payments',
      {
        direction: 'paid',
        amount: 100,
        paymentDate: '2026-11-04',
        paymentMethod: 'cash',
        cashAccountId: cash,
        departmentId: otherDep.id,
      },
      400,
    );
  checks.push(
    'Cheque receipt, direction/account-method edit, reversal and unlinked-department rejection',
  );

  const ledger = (
    await client.query(
      'SELECT le.entry_type,le.amount,c.code FROM ledger_entries le JOIN chart_of_accounts c ON c.id=le.account_id WHERE le.source_id IN (SELECT id FROM party_payments WHERE party_id=$1)',
      [partyId],
    )
  ).rows;
  assert(ledger.length > 0);
  const fundsNet = (code) =>
    ledger
      .filter((x) => x.code === code)
      .reduce(
        (n, e) =>
          n +
          (e.entry_type === 'debit' ? 1 : -1) *
            Math.round(Number(e.amount) * 100),
        0,
      );
  assert.equal(fundsNet('cash'), -550000);
  assert.equal(fundsNet('bank'), 250000);
  checks.push(
    'Cash outflow and bank inflow match the final employee payment statement',
  );
  assert(
    ledger.every((x) =>
      ['cash', 'bank', 'accounts_receivable', 'accounts_payable'].includes(
        x.code,
      ),
    ),
  );
  assert.equal(
    ledger.reduce(
      (n, e) =>
        n +
        (e.entry_type === 'debit' ? 1 : -1) *
          Math.round(Number(e.amount) * 100),
      0,
    ),
    0,
  );
  assert.deepEqual(await snapshot(), before);
  assert.equal(
    Number((await req('GET', '/employees/' + id)).baseSalary),
    12345,
  );
  checks.push(
    'Balanced general ledger; salary, withdrawals, advances, bonuses and base salary unchanged',
  );

  // Integrated salary recovery: no cash is moved when payroll offsets debt.
  await client.query('UPDATE employees SET base_salary=13000 WHERE id=$1', [
    id,
  ]);
  await payment('paid', 47000);
  assert.equal(await balance(), -50000);
  const salaryAccount = () =>
    req('GET', '/employees/' + id + '/salary-account');
  const payroll = (month, status = 201) =>
    req(
      'POST',
      '/payroll/runs',
      {
        employeeId: id,
        periodMonth: month,
        periodYear: 2026,
        recoverAdvances: false,
      },
      status,
    );
  const cancel = (run) =>
    req(
      'POST',
      '/employees/' + id + '/payroll/' + run.id + '/cancel',
      undefined,
      201,
    );
  const cashNet = async () =>
    Number(
      (
        await client.query(
          "SELECT COALESCE(SUM(CASE WHEN entry_type='debit' THEN amount ELSE -amount END),0) AS amount FROM ledger_entries WHERE cash_account_id=$1",
          [cash],
        )
      ).rows[0].amount,
    );
  const fundsBefore = await cashNet();
  let run = await payroll(7);
  assert.equal(+run.partyOffsetAmount, 0);
  assert.equal(+run.netPayable, 13000);
  assert.equal(+run.amountPaid, 0);
  assert.equal(await balance(), -37000);
  assert.equal(await cashNet(), fundsBefore);
  assert.equal(+(await salaryAccount()).availableBalance, 0);
  assert.equal(+(await salaryAccount()).totalOffset, 13000);
  await req(
    'POST',
    '/employees/' + id + '/salary-account/withdrawals',
    {
      amount: 1,
      withdrawalDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    400,
  );
  await payroll(7, 409);
  assert.equal(await balance(), -37000);
  await cancel(run);
  assert.equal(await balance(), -50000);
  assert.equal(await cashNet(), fundsBefore);
  run = await payroll(7);
  assert.equal(await balance(), -37000);
  const second = await payroll(8);
  assert.equal(+second.partyOffsetAmount, 0);
  assert.equal(await balance(), -24000);
  await payment('received', 20000);
  assert.equal(await balance(), -4000);
  const third = await payroll(9);
  assert.equal(+third.partyOffsetAmount, 0);
  assert.equal(+third.netPayable, 13000);
  assert.equal(await balance(), 9000);
  assert.equal(+(await salaryAccount()).availableBalance, 9000);
  checks.push(
    '50000 advance less 13000 salary = 37000 receivable, subsequent payroll/returns clear debt; excess salary stays withdrawable',
  );
  const withdrawal = await req(
    'POST',
    '/employees/' + id + '/salary-account/withdrawals',
    {
      amount: 4000,
      withdrawalDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    201,
  );
  assert.equal(+(await salaryAccount()).availableBalance, 5000);
  assert.equal(await balance(), 5000);
  const beforeAllocatedCancelForThird = await cashNet();
  await cancel(third);
  assert.equal(await cashNet(), beforeAllocatedCancelForThird + 4000);
  assert.equal(await balance(), -4000);
  assert.equal(+(await salaryAccount()).availableBalance, 0);
  checks.push(
    'Offset salary cannot be withdrawn twice; cancellation restores debt and handles partial cash withdrawal correctly',
  );
  const allocations = (
    await client.query(
      "SELECT le.entry_type,le.amount,a.code FROM ledger_entries le JOIN chart_of_accounts a ON a.id=le.account_id WHERE le.source_type='salary' AND le.source_id=$1",
      [second.id],
    )
  ).rows;
  assert(!allocations.some((e) => ['cash', 'bank'].includes(e.code)));
  assert.equal(
    allocations.reduce(
      (n, e) =>
        n +
        (e.entry_type === 'debit' ? 1 : -1) *
          Math.round(Number(e.amount) * 100),
      0,
    ),
    0,
  );
  assert.equal(
    (
      await client.query(
        'SELECT count(*) FROM employee_advances WHERE employee_id=$1',
        [id],
      )
    ).rows[0].count,
    '0',
  );
  assert.equal(
    (
      await client.query(
        'SELECT count(*) FROM employee_bonuses WHERE employee_id=$1',
        [id],
      )
    ).rows[0].count,
    '0',
  );
  checks.push(
    'Payroll offsets balance the ledger without moving funds or fabricating advance/bonus records',
  );
  const concurrent = await Promise.all([payroll(10), payroll(11)]);
  assert.equal(
    concurrent.reduce((n, r) => n + Number(r.partyOffsetAmount), 0),
    0,
  );
  assert.equal(
    concurrent.reduce((n, r) => n + Number(r.netPayable), 0),
    26000,
  );
  assert.equal(await balance(), 22000);
  assert.equal(+(await salaryAccount()).availableBalance, 22000);
  for (const r of concurrent) await cancel(r);
  assert.equal(await balance(), -4000);
  const duplicateBody = {
    employeeId: id,
    periodMonth: 6,
    periodYear: 2026,
    recoverAdvances: false,
  };
  const duplicates = await Promise.all(
    [1, 2].map(async () => {
      const response = await fetch('http://127.0.0.1:55739/payroll/runs', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(duplicateBody),
      });
      return { status: response.status, body: await response.json() };
    }),
  );
  assert.deepEqual(duplicates.map((r) => r.status).sort(), [201, 409]);
  assert.equal(await balance(), 9000);
  await cancel(duplicates.find((r) => r.status === 201).body.data);
  assert.equal(await balance(), -4000);
  checks.push(
    'Concurrent payroll runs cannot recover the same debt twice; duplicate periods return conflict without extra postings',
  );

  // User regression: salary is earned first, then a legacy advance is confirmed.
  const historyId = crypto.randomUUID();
  await client.query(
    "INSERT INTO employees(id,full_name,designation,base_salary,joining_date,department_id,is_active) VALUES($1,'QA Existing Salary','QA',30000,'2026-09-01',$2,true)",
    [historyId, dep],
  );
  const historyPayroll = (month, recoverAdvances = false) =>
    req(
      'POST',
      '/payroll/runs',
      {
        employeeId: historyId,
        periodMonth: month,
        periodYear: 2026,
        recoverAdvances,
      },
      201,
    );
  const historyAccount = () =>
    req('GET', '/employees/' + historyId + '/salary-account');
  const firstHistoryRun = await historyPayroll(9);
  await client.query('UPDATE employees SET base_salary=35000 WHERE id=$1', [
    historyId,
  ]);
  await historyPayroll(10);
  assert.equal(+(await historyAccount()).availableBalance, 65000);
  const historyLink = await req(
    'POST',
    '/employees/' + historyId + '/payment-account',
    undefined,
    201,
  );
  const historyStatement = () =>
    req('GET', '/parties/' + historyLink.partyId + '/statement');
  assert.equal(+(await historyStatement()).closingBalance, 65000);
  const advance = await req(
    'POST',
    '/employees/' + historyId + '/advances',
    { amount: 50000, advanceDate: '2026-11-04', reason: 'QA regression' },
    201,
  );
  assert.equal(+(await historyAccount()).availableBalance, 65000);
  const drawerBefore = await cashNet();
  await req(
    'POST',
    '/employees/' + historyId + '/advances/' + advance.id + '/confirm',
    { paymentMethod: 'cash', cashAccountId: cash },
    201,
  );
  assert.equal(await cashNet(), drawerBefore - 50000);
  assert.equal(+(await historyAccount()).availableBalance, 15000);
  assert.equal(+(await historyStatement()).closingBalance, 15000);
  assert.equal(
    (await historyAccount()).runs.reduce(
      (n, r) => n + Number(r.availableToWithdraw),
      0,
    ),
    15000,
  );
  assert.equal(
    (await historyStatement()).entries.filter(
      (e) => e.sourceType === 'advance' && e.sourceId === advance.id,
    ).length,
    1,
  );
  await req(
    'POST',
    '/employees/' + historyId + '/advances/' + advance.id + '/confirm',
    { paymentMethod: 'cash', cashAccountId: cash },
    400,
  );
  assert.equal(await cashNet(), drawerBefore - 50000);
  await req(
    'POST',
    '/employees/' + historyId + '/salary-account/withdrawals',
    {
      amount: 16000,
      withdrawalDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    400,
  );
  checks.push(
    'Exact regression: 65000 earned salary minus confirmed 50000 advance = 15000 available, with one cash debit and one linked advance statement row',
  );
  const recovered = await historyPayroll(11, true);
  assert.equal(+(await historyAccount()).availableBalance, 50000);
  assert.equal(+(await historyStatement()).closingBalance, 50000);
  await req(
    'POST',
    '/employees/' + historyId + '/payroll/' + recovered.id + '/cancel',
    undefined,
    201,
  );
  assert.equal(+(await historyAccount()).availableBalance, 15000);
  assert.equal(+(await historyStatement()).closingBalance, 15000);
  await req('PATCH', '/employees/' + historyId + '/advances/' + advance.id, {
    amount: 40000,
    advanceDate: '2026-11-04',
    reason: 'QA correction',
  });
  assert.equal(+(await historyAccount()).availableBalance, 25000);
  assert.equal(+(await historyStatement()).closingBalance, 25000);
  await req('DELETE', '/employees/' + historyId + '/advances/' + advance.id);
  assert.equal(+(await historyAccount()).availableBalance, 65000);
  assert.equal(+(await historyStatement()).closingBalance, 65000);
  assert.equal(await cashNet(), drawerBefore);
  checks.push(
    'Advance corrections and deletion restore salary availability and funds; legacy payroll recovery/cancellation does not double deduct',
  );
  await req(
    'POST',
    '/parties/' + historyLink.partyId + '/payments',
    {
      direction: 'paid',
      amount: 10000,
      paymentDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    201,
  );
  assert.equal(+(await historyAccount()).availableBalance, 55000);
  await req(
    'POST',
    '/employees/' + historyId + '/salary-account/withdrawals',
    {
      amount: 5000,
      withdrawalDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    201,
  );
  assert.equal(+(await historyAccount()).availableBalance, 50000);
  await req(
    'POST',
    '/parties/' + historyLink.partyId + '/payments',
    {
      direction: 'received',
      amount: 2000,
      paymentDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    201,
  );
  assert.equal(+(await historyAccount()).availableBalance, 52000);
  assert.equal(+(await historyStatement()).closingBalance, 52000);
  const rowsBeforeMigration = (await historyStatement()).entries.length;
  const fundsBeforeMigration = await cashNet();
  await historyMigration.up({
    query: (sql, params) => client.query(sql, params),
  });
  assert.equal((await historyStatement()).entries.length, rowsBeforeMigration);
  assert.equal(+(await historyAccount()).availableBalance, 52000);
  assert.equal(await cashNet(), fundsBeforeMigration);
  checks.push(
    'Salary, advances, withdrawals and party pay/receive share one balance; history relinking is idempotent and never moves funds',
  );
  const beforeAllocatedCancel = await cashNet();
  await req(
    'POST',
    '/employees/' + historyId + '/payroll/' + firstHistoryRun.id + '/cancel',
    undefined,
    201,
  );
  assert.equal(await cashNet(), beforeAllocatedCancel + 5000);
  assert.equal(+(await historyStatement()).closingBalance, 27000);
  assert.equal(+(await historyAccount()).availableBalance, 27000);
  checks.push(
    'Cancelling a salary with an allocated withdrawal refunds exactly that withdrawal and keeps the unified balance correct',
  );

  const concurrentWithdrawals = await Promise.all(
    [1, 2].map(async () => {
      const response = await fetch(
        'http://127.0.0.1:55739/employees/' +
          historyId +
          '/salary-account/withdrawals',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: 20000,
            withdrawalDate: '2026-11-04',
            paymentMethod: 'cash',
            cashAccountId: cash,
          }),
        },
      );
      return response.status;
    }),
  );
  assert.deepEqual(concurrentWithdrawals.sort(), [201, 400]);
  assert.equal(+(await historyAccount()).availableBalance, 7000);
  assert.equal(+(await historyStatement()).closingBalance, 7000);
  checks.push(
    'Concurrent withdrawals cannot spend the same available salary twice',
  );

  // Preserve history written by the earlier salary-offset implementation.
  const legacyId = crypto.randomUUID(),
    legacyRun = crypto.randomUUID();
  await client.query(
    "INSERT INTO employees(id,full_name,designation,base_salary,joining_date,department_id,is_active) VALUES($1,'QA Legacy Offset','QA',13000,'2026-09-01',$2,true)",
    [legacyId, dep],
  );
  const legacyLink = await req(
    'POST',
    '/employees/' + legacyId + '/payment-account',
    undefined,
    201,
  );
  await req(
    'POST',
    '/parties/' + legacyLink.partyId + '/payments',
    {
      direction: 'paid',
      amount: 50000,
      paymentDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    201,
  );
  await client.query(
    "INSERT INTO salary_runs(id,employee_id,period_month,period_year,base_salary,net_payable,party_offset_amount,payment_status,amount_paid) VALUES($1,$2,10,2026,13000,0,13000,'paid',0)",
    [legacyRun, legacyId],
  );
  for (const row of [
    {
      code: 'payroll_expense',
      type: 'debit',
      party: null,
      date: '2026-10-01',
      note: 'Payroll accrued for 10/2026',
    },
    {
      code: 'employee_salary_payable',
      type: 'credit',
      party: null,
      date: '2026-10-01',
      note: 'Payroll accrued for 10/2026',
    },
    {
      code: 'employee_salary_payable',
      type: 'debit',
      party: null,
      date: '2026-11-04',
      note: 'Salary applied to employee receivable for 10/2026',
    },
    {
      code: 'accounts_receivable',
      type: 'credit',
      party: legacyLink.partyId,
      date: '2026-11-04',
      note: 'Salary applied to employee receivable for 10/2026',
    },
  ])
    await client.query(
      "INSERT INTO ledger_entries(id,department_id,account_id,entry_type,amount,entry_date,source_type,source_id,party_id,description) SELECT $1,$2,id,$3,13000,$4,'salary',$5,$6,$7 FROM chart_of_accounts WHERE code=$8",
      [
        crypto.randomUUID(),
        dep,
        row.type,
        row.date,
        legacyRun,
        row.party,
        row.note,
        row.code,
      ],
    );
  const legacyStatement = () =>
    req('GET', '/parties/' + legacyLink.partyId + '/statement');
  assert.equal(+(await legacyStatement()).closingBalance, -37000);
  const beforeLegacyMigration = await cashNet();
  await historyMigration.up({
    query: (sql, params) => client.query(sql, params),
  });
  assert.equal(+(await legacyStatement()).closingBalance, -37000);
  const legacyAccount = await req(
    'GET',
    '/employees/' + legacyId + '/salary-account',
  );
  assert.equal(+legacyAccount.availableBalance, 0);
  assert.equal(+legacyAccount.totalAccrued, 13000);
  assert.equal(+legacyAccount.totalOffset, 13000);
  assert.equal(await cashNet(), beforeLegacyMigration);
  await req(
    'POST',
    '/employees/' + legacyId + '/payroll/' + legacyRun + '/cancel',
    undefined,
    201,
  );
  assert.equal(+(await legacyStatement()).closingBalance, -50000);
  await historyMigration.up({
    query: (sql, params) => client.query(sql, params),
  });
  assert.equal(+(await legacyStatement()).closingBalance, -50000);
  checks.push(
    'Existing salary offsets and their cancellations survive history linking without duplicate credits or cash movement',
  );

  const fundsBeforeBonus = await cashNet();
  const lateBonus = await req(
    'POST',
    '/employees/' + historyId + '/bonuses',
    { amount: 1000, bonusDate: '2026-10-15', reason: 'QA linked bonus' },
    201,
  );
  assert.equal(+(await historyAccount()).availableBalance, 8000);
  assert.equal(+(await historyStatement()).closingBalance, 8000);
  assert.equal(await cashNet(), fundsBeforeBonus);
  await req('DELETE', '/employees/' + historyId + '/bonuses/' + lateBonus.id);
  assert.equal(+(await historyAccount()).availableBalance, 7000);
  assert.equal(+(await historyStatement()).closingBalance, 7000);
  checks.push(
    'Bonuses added after payroll and their corrections appear in the same account immediately without cash movement',
  );

  const autoId = crypto.randomUUID();
  await client.query(
    "INSERT INTO employees(id,full_name,designation,base_salary,joining_date,department_id,is_active) VALUES($1,'QA Auto Link','QA',13000,'2026-09-01',$2,true)",
    [autoId, dep],
  );
  await req(
    'POST',
    '/payroll/runs',
    {
      employeeId: autoId,
      periodMonth: 10,
      periodYear: 2026,
      recoverAdvances: false,
    },
    201,
  );
  const autoAdvance = await req(
    'POST',
    '/employees/' + autoId + '/advances',
    { amount: 5000, advanceDate: '2026-11-04' },
    201,
  );
  await req(
    'POST',
    '/employees/' + autoId + '/advances/' + autoAdvance.id + '/confirm',
    { paymentMethod: 'cash', cashAccountId: cash },
    201,
  );
  const autoEmployee = await req('GET', '/employees/' + autoId);
  assert(autoEmployee.partyId);
  assert.equal(
    +(await req('GET', '/employees/' + autoId + '/salary-account'))
      .availableBalance,
    8000,
  );
  assert.equal(
    +(await req('GET', '/parties/' + autoEmployee.partyId + '/statement'))
      .closingBalance,
    8000,
  );
  checks.push(
    'Confirming an advance automatically links an older unlinked employee and their existing earned salary',
  );

  let employeeRole = (
    await client.query(
      "SELECT id FROM roles WHERE UPPER(name)='EMPLOYEE' LIMIT 1",
    )
  ).rows[0]?.id;
  if (!employeeRole) {
    employeeRole = crypto.randomUUID();
    await client.query("INSERT INTO roles(id,name) VALUES($1,'EMPLOYEE')", [
      employeeRole,
    ]);
  }
  const makeUser = async (name) => {
    const userId = crypto.randomUUID();
    await client.query(
      'INSERT INTO users(id,full_name,email,password_hash,role_id,department_id,is_active) VALUES($1,$2,$3,$4,$5,$6,true)',
      [userId, name, userId + '@qa.invalid', 'test-only', employeeRole, dep],
    );
    return userId;
  };
  const originalUser = await makeUser('QA Reused Employee');
  const originalParty = crypto.randomUUID();
  await client.query(
    "INSERT INTO parties(id,name,party_type,user_id,primary_department_id) VALUES($1,'QA Reused Employee','shop_owner',$2,$3)",
    [originalParty, originalUser, dep],
  );
  await client.query(
    'INSERT INTO party_departments(party_id,department_id) VALUES($1,$2)',
    [originalParty, dep],
  );
  const payParty = (partyId, amount) =>
    req(
      'POST',
      '/parties/' + partyId + '/payments',
      {
        direction: 'paid',
        amount,
        paymentDate: '2026-11-04',
        paymentMethod: 'cash',
        cashAccountId: cash,
      },
      201,
    );
  await payParty(originalParty, 26800);
  const registration = {
    userId: originalUser,
    fullName: 'Ignored input name',
    designation: 'QA',
    baseSalary: 13000,
    joiningDate: '2026-11-01',
    departmentId: dep,
  };
  const registered = await req('POST', '/employees', registration, 201);
  assert.equal(registered.partyId, originalParty);
  assert.equal(
    (await req('GET', '/parties/' + originalParty)).partyType,
    'employee',
  );
  assert.equal(
    +(await req('GET', '/parties/' + originalParty + '/statement'))
      .closingBalance,
    -26800,
  );
  await req('POST', '/employees', registration, 409);
  const existingAccountRequest = {
    userId: originalUser,
    partyType: 'employee',
    name: 'QA Reused Employee',
    primaryDepartmentId: dep,
    departmentIds: [dep],
  };
  const reused = await Promise.all(
    [1, 2].map(() => req('POST', '/parties', existingAccountRequest, 201)),
  );
  assert(reused.every((party) => party.id === originalParty));
  assert.equal(
    (
      await client.query(
        'SELECT count(*) FROM parties WHERE user_id=$1 AND deleted_at IS NULL',
        [originalUser],
      )
    ).rows[0].count,
    '1',
  );
  checks.push(
    'Payroll registration reuses the registered user account even with a former shop-owner label; repeat registration conflicts and concurrent party creation reuses one ID',
  );
  const otherUser = await makeUser('QA Reused Employee');
  const otherEmployee = await req(
    'POST',
    '/employees',
    { ...registration, userId: otherUser },
    201,
  );
  assert.notEqual(otherEmployee.partyId, originalParty);
  checks.push(
    'Different registered users with identical names keep separate accounts',
  );

  await req('PATCH', '/employees/' + registered.id, { userId: otherUser }, 409);
  await req('PATCH', '/parties/' + originalParty, { userId: otherUser }, 409);
  const raceUser = await makeUser('QA Concurrent Registration');
  const simultaneousRegistrations = await Promise.all(
    [1, 2].map(async () => {
      const response = await fetch('http://127.0.0.1:55739/employees', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ...registration, userId: raceUser }),
      });
      return response.status;
    }),
  );
  assert.deepEqual(simultaneousRegistrations.sort(), [201, 409]);
  assert.equal(
    (
      await client.query('SELECT count(*) FROM employees WHERE user_id=$1', [
        raceUser,
      ])
    ).rows[0].count,
    '1',
  );
  assert.equal(
    (
      await client.query(
        'SELECT count(*) FROM parties WHERE user_id=$1 AND deleted_at IS NULL',
        [raceUser],
      )
    ).rows[0].count,
    '1',
  );
  checks.push(
    'Concurrent registration creates one payroll record and one account; existing identities cannot be reassigned through employee or party editing',
  );
  const repairUser = await makeUser('QA Duplicate Repair'),
    repairEmployee = crypto.randomUUID(),
    oldParty = crypto.randomUUID(),
    duplicateParty = crypto.randomUUID();
  await client.query(
    "INSERT INTO parties(id,name,party_type,user_id,primary_department_id) VALUES($1,'QA Duplicate Repair','shop_owner',$2,$3)",
    [oldParty, repairUser, dep],
  );
  await client.query(
    "INSERT INTO parties(id,name,party_type,primary_department_id,notes) VALUES($1,'QA Duplicate Repair','employee',$2,$3)",
    [duplicateParty, dep, 'Payment account for employee ' + repairEmployee],
  );
  for (const p of [oldParty, duplicateParty])
    await client.query(
      'INSERT INTO party_departments(party_id,department_id) VALUES($1,$2)',
      [p, dep],
    );
  await client.query(
    "INSERT INTO employees(id,user_id,party_id,full_name,designation,base_salary,joining_date,department_id,is_active) VALUES($1,$2,$3,'QA Duplicate Repair','QA',13000,'2026-11-01',$4,true)",
    [repairEmployee, repairUser, duplicateParty, dep],
  );
  await payParty(oldParty, 26800);
  await payParty(duplicateParty, 1000);
  await req(
    'POST',
    '/payroll/runs',
    {
      employeeId: repairEmployee,
      periodMonth: 11,
      periodYear: 2026,
      recoverAdvances: false,
    },
    201,
  );
  const beforeRepairCash = await cashNet();
  const beforeRepairEntries = (
    await client.query(
      'SELECT id,amount,entry_type,source_type,source_id FROM ledger_entries ORDER BY id',
    )
  ).rows;
  const repairAdapter = {
    query: async (sql, params) => (await client.query(sql, params)).rows,
  };
  await client.query('BEGIN');
  try {
    await identityMigration.up(repairAdapter);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  assert.equal(
    (await req('GET', '/employees/' + repairEmployee)).partyId,
    oldParty,
  );
  assert.equal(
    +(await req('GET', '/parties/' + oldParty + '/statement')).closingBalance,
    -14800,
  );
  assert.equal(
    (
      await client.query(
        'SELECT count(*) FROM party_payments WHERE party_id=$1',
        [oldParty],
      )
    ).rows[0].count,
    '2',
  );
  assert(
    (
      await client.query('SELECT deleted_at FROM parties WHERE id=$1', [
        duplicateParty,
      ])
    ).rows[0].deleted_at,
  );
  assert.equal(await cashNet(), beforeRepairCash);
  assert.deepEqual(
    (
      await client.query(
        'SELECT id,amount,entry_type,source_type,source_id FROM ledger_entries ORDER BY id',
      )
    ).rows,
    beforeRepairEntries,
  );
  await identityMigration.up(repairAdapter);
  assert.equal(
    +(await req('GET', '/parties/' + oldParty + '/statement')).closingBalance,
    -14800,
  );
  let uniquenessRejected = false;
  try {
    await client.query(
      "INSERT INTO parties(id,name,party_type,user_id,primary_department_id) VALUES($1,'Blocked duplicate','employee',$2,$3)",
      [crypto.randomUUID(), repairUser, dep],
    );
  } catch (error) {
    uniquenessRejected = error.code === '23505';
  }
  assert(uniquenessRejected);
  checks.push(
    'Repair preserves the original account ID, both payment histories, payroll, every ledger amount/source and cash; repeated repair is idempotent and database uniqueness rejects new duplicates',
  );

  const editableRun = await req(
    'POST',
    '/payroll/runs',
    {
      employeeId: registered.id,
      periodMonth: 10,
      periodYear: 2026,
      recoverAdvances: false,
    },
    201,
  );
  const fundsBeforePayrollEdit = await cashNet();
  const updatedRun = await req(
    'PATCH',
    '/employees/' + registered.id + '/payroll/' + editableRun.id,
    {
      baseSalary: 15000,
      manualDeduction: 1000,
      deductionReason: 'QA correction',
    },
  );
  assert.equal(+updatedRun.netPayable, 14000);
  assert.equal(
    +(await req('GET', '/employees/' + registered.id)).baseSalary,
    13000,
  );
  assert.equal(
    +(await req('GET', '/parties/' + originalParty + '/statement'))
      .closingBalance,
    -12800,
  );
  const correctionCount = (
    await client.query(
      "SELECT count(*) FROM ledger_entries WHERE source_type='salary' AND source_id=$1",
      [editableRun.id],
    )
  ).rows[0].count;
  await req(
    'PATCH',
    '/employees/' + registered.id + '/payroll/' + editableRun.id,
    {
      baseSalary: 15000,
      manualDeduction: 1000,
      deductionReason: 'QA correction',
    },
  );
  assert.equal(
    (
      await client.query(
        "SELECT count(*) FROM ledger_entries WHERE source_type='salary' AND source_id=$1",
        [editableRun.id],
      )
    ).rows[0].count,
    correctionCount,
  );
  assert.equal(await cashNet(), fundsBeforePayrollEdit);
  await req(
    'PATCH',
    '/employees/' + otherEmployee.id + '/payroll/' + editableRun.id,
    { baseSalary: 16000 },
    404,
  );
  const paidRun = await req(
    'POST',
    '/payroll/runs',
    {
      employeeId: otherEmployee.id,
      periodMonth: 10,
      periodYear: 2026,
      recoverAdvances: false,
    },
    201,
  );
  await req(
    'POST',
    '/employees/' + otherEmployee.id + '/salary-account/withdrawals',
    {
      amount: 5000,
      withdrawalDate: '2026-11-04',
      paymentMethod: 'cash',
      cashAccountId: cash,
    },
    201,
  );
  await req(
    'PATCH',
    '/employees/' + otherEmployee.id + '/payroll/' + paidRun.id,
    { baseSalary: 4999 },
    400,
  );
  const lowerRun = await req(
    'PATCH',
    '/employees/' + otherEmployee.id + '/payroll/' + paidRun.id,
    { baseSalary: 6000 },
  );
  assert.equal(+lowerRun.netPayable, 6000);
  assert.equal(
    +(await req('GET', '/employees/' + otherEmployee.id + '/salary-account'))
      .availableBalance,
    1000,
  );
  checks.push(
    'Monthly payroll updates reconcile exact accounting deltas, preserve future employee salary and cash, reject edits below withdrawals, and do not duplicate correction postings',
  );
  const originalSalaryEntries = (await client.query("SELECT id, entry_date::text, amount::text, entry_type FROM ledger_entries WHERE source_type='salary' AND source_id=$1 ORDER BY id", [paidRun.id])).rows;
  const movedRun = await req('PATCH', '/employees/' + otherEmployee.id + '/payroll/' + paidRun.id, { periodMonth: 12, periodYear: 2026 });
  assert.equal(movedRun.periodMonth, 12);
  assert.equal(+movedRun.amountPaid, 5000);
  assert.equal(await cashNet(), fundsBeforePayrollEdit - 5000);
  assert.deepEqual((await client.query('SELECT id, entry_date::text, amount::text, entry_type FROM ledger_entries WHERE id=ANY($1::uuid[]) ORDER BY id', [originalSalaryEntries.map(e => e.id)])).rows, originalSalaryEntries);
  const accrualDates = (await client.query("SELECT entry_date::text, SUM(CASE WHEN entry_type='credit' THEN amount ELSE -amount END)::text AS amount FROM ledger_entries WHERE source_type='salary' AND source_id=$1 AND account_id=(SELECT id FROM chart_of_accounts WHERE code='employee_salary_payable') GROUP BY entry_date ORDER BY entry_date", [paidRun.id])).rows;
  assert.equal(+accrualDates.find(e => e.entry_date === '2026-10-01').amount, 0);
  assert.equal(+accrualDates.find(e => e.entry_date === '2026-12-01').amount, 6000);
  const movedEntryCount = (await client.query("SELECT count(*) FROM ledger_entries WHERE source_type='salary' AND source_id=$1", [paidRun.id])).rows[0].count;
  await req('PATCH', '/employees/' + otherEmployee.id + '/payroll/' + paidRun.id, { periodMonth: 12, periodYear: 2026 });
  assert.equal((await client.query("SELECT count(*) FROM ledger_entries WHERE source_type='salary' AND source_id=$1", [paidRun.id])).rows[0].count, movedEntryCount);
  await req('PATCH', '/employees/' + otherEmployee.id + '/payroll/' + paidRun.id, { periodMonth: 10, periodYear: 2026 });
  checks.push('Payroll month corrections preserve immutable ledger rows and withdrawals, move net accruals with balanced reversals, preserve cash, and are idempotent');
  const report = await req(
    'GET',
    '/reports/partner-profit-share?startDate=2026-10-01&endDate=2026-10-31',
  );
  const partnerDepartment = report.departments.find(
    (d) => d.partners.length > 0,
  );
  assert(partnerDepartment, 'QA fixture requires a department with partners');
  if (!partnerDepartment.configured)
    await req(
      'PUT',
      '/reports/partner-shares/' + partnerDepartment.departmentId,
      {
        allocationMode: 'equal',
        shares: partnerDepartment.partners.map((p) => ({ userId: p.userId })),
      },
    );
  await client.query("DELETE FROM ledger_entries WHERE department_id=$1 AND description LIKE 'Partner profit share:%'",[partnerDepartment.departmentId]);
  const period = { startDate: '2026-10-01', endDate: '2026-10-31' };
  const fresh = (
    await req(
      'GET',
      '/reports/partner-profit-share?startDate=' +
        period.startDate +
        '&endDate=' +
        period.endDate,
    )
  ).departments.find((d) => d.departmentId === partnerDepartment.departmentId);
  const profitPath =
    '/reports/partner-profit-share/' + fresh.departmentId + '/post';
  await req('POST', profitPath, { expectedNetProfit: fresh.netProfit }, 400);
  await req(
    'POST',
    profitPath,
    {
      startDate: '2026-11-01',
      endDate: '2026-10-01',
      expectedNetProfit: fresh.netProfit,
    },
    400,
  );
  const profitCashBefore = await cashNet();
  await req(
    'POST',
    profitPath,
    { ...period, expectedNetProfit: fresh.netProfit },
    201,
  );
  const repeated = await req(
    'POST',
    profitPath,
    { ...period, expectedNetProfit: fresh.netProfit },
    201,
  );
  assert.equal(repeated.changed, false);
  await req(
    'POST',
    profitPath,
    { ...period, expectedNetProfit: (Number(fresh.netProfit) + 1).toFixed(2) },
    409,
  );
  const overlap = { startDate: '2026-10-15', endDate: '2026-11-04' };
  const overlapPreview = (
    await req(
      'GET',
      '/reports/partner-profit-share?startDate=' +
        overlap.startDate +
        '&endDate=' +
        overlap.endDate,
    )
  ).departments.find((d) => d.departmentId === fresh.departmentId);
  await req(
    'POST',
    profitPath,
    { ...overlap, expectedNetProfit: overlapPreview.netProfit },
    409,
  );
  assert.equal(await cashNet(), profitCashBefore);
  checks.push(
    'Profit/loss posts only an explicit selected period; missing/reversed dates, stale previews and overlaps are rejected; repeat posting and cash preservation verified',
  );
  const staff = (
    await client.query(
      "SELECT u.id FROM users u JOIN roles r ON r.id=u.role_id WHERE lower(r.name)='department_staff' AND u.deleted_at IS NULL LIMIT 1",
    )
  ).rows[0];
  if (staff) {
    await req(
      'POST',
      '/employees/' + id + '/payment-account',
      undefined,
      403,
      jwt.sign({ sub: staff.id }, secret, { expiresIn: '10m' }),
    );
    checks.push('Department staff cannot enable accounts');
  }
  const reportResult = {
    passed: true,
    target: 'Isolated QA PostgreSQL copy only',
    checks,
  };
  fs.writeFileSync(
    path.join(sandbox, 'result.json'),
    JSON.stringify(reportResult, null, 2),
  );
  console.log(JSON.stringify(reportResult, null, 2));
})()
  .catch((e) => {
    console.error(e.stack);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (child) {
      if (child.connected) child.send({ type: 'shutdown' });
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          child.kill();
          resolve();
        }, 10000);
        child.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    if (client) await client.end();
    if (started)
      execFileSync(pgctl, ['-D', data, '-m', 'fast', '-w', 'stop'], {
        stdio: 'ignore',
        windowsHide: true,
      });
  });
