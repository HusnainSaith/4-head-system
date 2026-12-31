import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { centsToMoney, moneyToCents } from '../../common/utils/money.util';
import { DayBookQueryDto } from './dto/day-book-query.dto';

// Table/column identifiers are constants; every user-provided value is bound.
const sources = [
  [
    'brokerage_sales',
    'sale',
    'sale_date',
    'amount_received',
    'description',
    "t.status::text='active'",
  ],
  [
    'brokerage_purchases',
    'purchase',
    'purchase_date',
    'amount_paid',
    'description',
    "t.status::text='active'",
  ],
  [
    'supply_sales',
    'sale',
    'sale_date',
    'amount_received',
    'notes',
    "t.status='posted'",
  ],
  [
    'supply_purchases',
    'purchase',
    'purchase_date',
    'amount_paid',
    'notes',
    "t.status='posted'",
  ],
  ['wastage_sales', 'sale', 'sale_date', 'amount_received', 'notes', 'TRUE'],
  [
    'wastage_purchases',
    'purchase',
    'purchase_date',
    'amount_paid',
    'notes',
    'TRUE',
  ],
  [
    'shop_sales',
    'sale',
    'sale_date',
    'amount_received',
    'notes',
    'TRUE',
    'customer_party_id',
  ],
  [
    'shop_purchases',
    'purchase',
    'purchase_date',
    'amount_paid',
    'notes',
    "t.status='posted'",
  ],
];
export const DAY_BOOK_TRANSACTIONS_SQL =
  sources
    .map(
      ([
        table,
        kind,
        date,
        settled,
        notes,
        active,
        partyColumn = 'party_id',
      ]) => `
 SELECT t.id, '${kind}' AS kind, t.${date}::text AS date,
 t.department_id AS "departmentId", d.name AS "departmentName", d.type AS "departmentType",
 t.${partyColumn} AS "partyId", COALESCE(p.name,'Cash / unassigned party') AS "partyName",
 t.quantity_kg::text AS "quantityKg", t.rate_per_kg::text AS "ratePerKg",
 t.total_amount::text AS "totalAmount", t.${settled}::text AS settled,
 t.outstanding_amount::text AS outstanding, t.${notes} AS notes
 FROM ${table} t JOIN departments d ON d.id=t.department_id LEFT JOIN parties p ON p.id=t.${partyColumn}
 WHERE t.deleted_at IS NULL AND ${active} AND t.${date} >= $1::date AND t.${date} <= $2::date
 AND ($3::uuid IS NULL OR t.department_id=$3::uuid)
`,
    )
    .join(' UNION ALL ') + ' ORDER BY date, "departmentName", kind, id';

export interface DayBookTransaction {
  id: string;
  kind: 'sale' | 'purchase';
  date: string;
  departmentId: string;
  departmentName: string;
  departmentType: string;
  partyId: string | null;
  partyName: string;
  quantityKg: string;
  ratePerKg: string;
  totalAmount: string;
  settled: string;
  outstanding: string;
  notes: string | null;
}
export interface DayBookActivity {
  id: string;
  date: string;
  departmentId: string;
  departmentName: string;
  partyId: string;
  partyName: string;
  sourceType: string;
  sourceId: string;
  entryType: 'debit' | 'credit';
  amount: string;
  notes: string | null;
  runningBalance?: string;
}
export interface DayBookParty {
  partyId: string;
  partyName: string;
  departmentId: string;
  departmentName: string;
  sales: string;
  purchases: string;
  openingBalance: string;
  periodDebit: string;
  periodCredit: string;
  closingBalance: string;
  currentBalance: string;
  paymentsReceived: string;
  paymentsPaid: string;
  periodNet: string;
}
const money = (n: bigint) => centsToMoney(n);
const keyOf = (r: { departmentId: string; partyId: string | null }) =>
  `${r.departmentId}:${r.partyId}`;
export function buildDayBook(
  query: DayBookQueryDto,
  transactions: DayBookTransaction[],
  balances: any[],
  ledger: DayBookActivity[] = [],
) {
  const parties: DayBookParty[] = balances.map((r) => ({
    ...r,
    sales: '0.00',
    purchases: '0.00',
    paymentsReceived: '0.00',
    paymentsPaid: '0.00',
    periodNet: money(
      moneyToCents(r.periodCredit) - moneyToCents(r.periodDebit),
    ),
  }));
  const totals: Record<string, bigint> = {
    sales: 0n,
    purchases: 0n,
    saleReceipts: 0n,
    purchasePayments: 0n,
    paymentsReceived: 0n,
    paymentsPaid: 0n,
    initialPayable: 0n,
    initialReceivable: 0n,
    openingPayable: 0n,
    openingReceivable: 0n,
    periodPayable: 0n,
    periodReceivable: 0n,
    periodDebit: 0n,
    periodCredit: 0n,
    closingPayable: 0n,
    closingReceivable: 0n,
    currentPayable: 0n,
    currentReceivable: 0n,
  };
  const byKey = new Map(parties.map((r) => [keyOf(r), r]));
  const addPayment = (
    party: DayBookParty | undefined,
    field: 'paymentsReceived' | 'paymentsPaid',
    amount: bigint,
  ) => {
    totals[field] += amount;
    if (party) party[field] = money(moneyToCents(party[field]) + amount);
  };
  for (const row of transactions) {
    const total = moneyToCents(row.totalAmount),
      settled = moneyToCents(row.settled),
      sale = row.kind === 'sale',
      party = byKey.get(keyOf(row));
    totals[sale ? 'sales' : 'purchases'] += total;
    totals[sale ? 'saleReceipts' : 'purchasePayments'] += settled;
    addPayment(party, sale ? 'paymentsReceived' : 'paymentsPaid', settled);
    const signed = moneyToCents(row.outstanding) * (sale ? -1n : 1n);
    if (row.partyId)
      totals[signed > 0n ? 'initialPayable' : 'initialReceivable'] +=
        signed > 0n ? signed : -signed;
    if (party) {
      const field = sale ? 'sales' : 'purchases';
      party[field] = money(moneyToCents(party[field]) + total);
    }
  }
  // Net the immutable entries for each payment in the selected period. Edits,
  // reversals and split AP/AR postings must not count the same payment twice.
  const paymentNets = new Map<
    string,
    { party: DayBookParty | undefined; amount: bigint }
  >();
  const running = new Map(
    parties.map((r) => [keyOf(r), moneyToCents(r.openingBalance)]),
  );
  const activity = ledger.map((row) => {
    const key = keyOf(row),
      delta =
        moneyToCents(row.amount) * (row.entryType === 'credit' ? 1n : -1n);
    const balance = (running.get(key) ?? 0n) + delta;
    running.set(key, balance);
    if (row.sourceType === 'payment') {
      const paymentKey = `${key}:${row.sourceId}`,
        previous = paymentNets.get(paymentKey);
      paymentNets.set(paymentKey, {
        party: byKey.get(key),
        amount: (previous?.amount ?? 0n) + delta,
      });
    }
    return { ...row, runningBalance: money(balance) };
  });
  for (const { party, amount } of paymentNets.values())
    addPayment(
      party,
      amount >= 0n ? 'paymentsReceived' : 'paymentsPaid',
      amount >= 0n ? amount : -amount,
    );
  for (const row of parties) {
    for (const period of ['opening', 'closing', 'current'] as const) {
      const value = moneyToCents(row[`${period}Balance`]);
      totals[`${period}${value >= 0n ? 'Payable' : 'Receivable'}`] +=
        value >= 0n ? value : -value;
    }
    const net = moneyToCents(row.periodNet);
    totals[net >= 0n ? 'periodPayable' : 'periodReceivable'] +=
      net >= 0n ? net : -net;
    totals.periodDebit += moneyToCents(row.periodDebit);
    totals.periodCredit += moneyToCents(row.periodCredit);
  }
  return {
    from: query.from,
    to: query.to,
    departmentId: query.departmentId ?? null,
    transactions,
    activity,
    parties,
    summary: Object.fromEntries(
      Object.entries(totals).map(([key, value]) => [key, money(value)]),
    ),
    transactionCount: transactions.length,
    activityCount: activity.length,
    partyCount: parties.length,
  };
}

// The summary includes only parties trading in the range, while their payments
// in that same range still affect movement. One party stays one row across departments.
export function buildDayBookSummary(
  query: DayBookQueryDto,
  transactions: DayBookTransaction[],
  balances: any[],
  ledger: DayBookActivity[],
) {
  const scope = query.departmentId ?? 'all';
  const trading = transactions.filter((t) => t.partyId);
  const ids = new Set(trading.map((t) => t.partyId));
  const normalize = <T extends { departmentId: string }>(r: T) => ({
    ...r,
    departmentId: scope,
  });
  const raw = buildDayBook(
    query,
    trading.map(normalize),
    balances.filter((b) => ids.has(b.partyId)).map(normalize),
    ledger.filter((r) => ids.has(r.partyId)).map(normalize),
  );
  const weights = new Map<string, { sale: bigint; purchase: bigint }>();
  const units = (value: string) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
  };
  const kg = (value: bigint) =>
    value / 1000n + '.' + String(value % 1000n).padStart(3, '0');
  for (const row of trading) {
    const weight = weights.get(row.partyId!) ?? { sale: 0n, purchase: 0n };
    weight[row.kind] += units(row.quantityKg);
    weights.set(row.partyId!, weight);
  }
  const parts = (value: string) => {
    const n = moneyToCents(value);
    return {
      payable: money(n > 0n ? n : 0n),
      receivable: money(n < 0n ? -n : 0n),
    };
  };
  const parties = raw.parties.map((p) => {
    const weight = weights.get(p.partyId)!;
    return {
      ...p,
      saleWeightKg: kg(weight.sale),
      purchaseWeightKg: kg(weight.purchase),
      periodPayable: parts(p.periodNet).payable,
      periodReceivable: parts(p.periodNet).receivable,
      overallPayable: parts(p.currentBalance).payable,
      overallReceivable: parts(p.currentBalance).receivable,
    };
  });
  return {
    from: raw.from,
    to: raw.to,
    departmentId: raw.departmentId,
    parties,
    summary: raw.summary,
    partyCount: parties.length,
    transactionCount: trading.length,
  };
}
@Injectable()
export class DayBookService {
  constructor(private readonly dataSource: DataSource) {}
  async getDayBook(query: DayBookQueryDto) {
    if (query.from > query.to)
      throw new BadRequestException('From date must be on or before To date');
    return this.dataSource.transaction('REPEATABLE READ', async (manager) => {
      await manager.query('SET TRANSACTION READ ONLY');
      const values = [query.from, query.to, query.departmentId ?? null];
      const transactions: DayBookTransaction[] = await manager.query(
        DAY_BOOK_TRANSACTIONS_SQL,
        values,
      );
      const ids = [
        ...new Set(transactions.filter((t) => t.partyId).map((t) => t.partyId)),
      ];
      if (!ids.length)
        return {
          success: true,
          message: 'Day book retrieved successfully',
          data: buildDayBookSummary(query, [], [], []),
        };
      const ledger: DayBookActivity[] = await manager.query(
        `
    SELECT le.id,le.entry_date::text AS date,le.department_id AS "departmentId",le.party_id AS "partyId",
     le.source_type AS "sourceType",le.source_id AS "sourceId",le.entry_type AS "entryType",le.amount::text AS amount
    FROM ledger_entries le WHERE le.entry_date BETWEEN $1::date AND $2::date
     AND ($3::uuid IS NULL OR le.department_id=$3::uuid) AND le.party_id=ANY($4::uuid[])
    ORDER BY le.entry_date,le.created_at,le.id`,
        [...values, ids],
      );
      const balances = await manager.query(
        `
    SELECT p.id AS "partyId",p.name AS "partyName",$3::text AS "departmentId",'' AS "departmentName",
     COALESCE(SUM(CASE WHEN le.entry_date<$1::date THEN CASE WHEN le.entry_type='credit' THEN le.amount ELSE -le.amount END ELSE 0 END),0)::text AS "openingBalance",
     COALESCE(SUM(CASE WHEN le.entry_date BETWEEN $1::date AND $2::date AND le.source_type<>'opening_balance' AND le.entry_type='debit' THEN le.amount ELSE 0 END),0)::text AS "periodDebit",
     COALESCE(SUM(CASE WHEN le.entry_date BETWEEN $1::date AND $2::date AND le.source_type<>'opening_balance' AND le.entry_type='credit' THEN le.amount ELSE 0 END),0)::text AS "periodCredit",
     COALESCE(SUM(CASE WHEN le.entry_date<=$2::date THEN CASE WHEN le.entry_type='credit' THEN le.amount ELSE -le.amount END ELSE 0 END),0)::text AS "closingBalance",
     COALESCE(SUM(CASE WHEN le.entry_type='credit' THEN le.amount ELSE -le.amount END),0)::text AS "currentBalance"
    FROM parties p LEFT JOIN ledger_entries le ON le.party_id=p.id AND ($3::uuid IS NULL OR le.department_id=$3::uuid)
    WHERE p.id=ANY($4::uuid[]) GROUP BY p.id,p.name ORDER BY p.name,p.id`,
        [...values, ids],
      );
      return {
        success: true,
        message: 'Day book retrieved successfully',
        data: buildDayBookSummary(query, transactions, balances, ledger),
      };
    });
  }
}
