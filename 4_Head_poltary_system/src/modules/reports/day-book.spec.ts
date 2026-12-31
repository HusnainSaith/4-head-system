import {
  buildDayBookSummary,
  buildDayBook,
  DAY_BOOK_TRANSACTIONS_SQL,
  DayBookService,
} from './day-book.service';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { DayBookQueryDto } from './dto/day-book-query.dto';
const transaction = (overrides: any = {}) => ({
  id: 'sale',
  kind: 'sale',
  date: '2026-10-12',
  departmentId: 'dept',
  departmentName: 'Brokerage',
  departmentType: 'BROKERAGE',
  partyId: 'party',
  partyName: 'Farm',
  quantityKg: '1',
  ratePerKg: '0.10',
  totalAmount: '0.10',
  settled: '0',
  outstanding: '0.10',
  notes: null,
  ...overrides,
});
describe('Day book accounting and validation', () => {
  it('sums decimal currency exactly and separates payable from receivable without netting parties', () => {
    const rows = [
      transaction(),
      transaction({ id: 'sale2', totalAmount: '0.20', outstanding: '0.20' }),
      transaction({
        id: 'purchase',
        kind: 'purchase',
        partyId: 'other',
        totalAmount: '5',
        outstanding: '5',
      }),
    ];
    const balances = [
      {
        partyId: 'party',
        departmentId: 'dept',
        partyName: 'Farm',
        departmentName: 'Brokerage',
        openingBalance: '-10.00',
        periodDebit: '0.30',
        periodCredit: '0',
        closingBalance: '-10.30',
        currentBalance: '-5.00',
      },
      {
        partyId: 'other',
        departmentId: 'dept',
        partyName: 'Supplier',
        departmentName: 'Brokerage',
        openingBalance: '20',
        periodDebit: '0',
        periodCredit: '5',
        closingBalance: '25',
        currentBalance: '30',
      },
    ];
    const report = buildDayBook(
      { from: '2026-10-12', to: '2026-10-12' },
      rows as any,
      balances,
    );
    expect(report.summary).toMatchObject({
      sales: '0.30',
      purchases: '5.00',
      closingPayable: '25.00',
      closingReceivable: '10.30',
      currentPayable: '30.00',
      currentReceivable: '5.00',
      initialPayable: '5.00',
      initialReceivable: '0.30',
    });
    expect(report.parties[0].sales).toBe('0.30');
    expect(report.transactionCount).toBe(3);
  });
  it('handles overpayments crossing zero and excludes cash/unassigned parties from party balances', () => {
    const result = buildDayBook(
      { from: '2026-10-01', to: '2026-10-18' },
      [
        transaction({ outstanding: '-5' }),
        transaction({ kind: 'purchase', outstanding: '-3' }),
        transaction({ partyId: null, outstanding: '9' }),
      ] as any,
      [],
    );
    expect(result.summary.initialPayable).toBe('5.00');
    expect(result.summary.initialReceivable).toBe('3.00');
    expect(result.partyCount).toBe(0);
  });
  it('uses a read-only consistent snapshot and skips the balance query for empty ranges', async () => {
    const manager = {
      query: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
    };
    const source = {
      transaction: jest.fn(async (_isolation: any, callback: any) =>
        callback(manager),
      ),
    };
    const result = await new DayBookService(source as any).getDayBook({
      from: '2026-10-12',
      to: '2026-10-12',
    });
    expect(source.transaction).toHaveBeenCalledWith(
      'REPEATABLE READ',
      expect.any(Function),
    );
    expect(manager.query).toHaveBeenNthCalledWith(
      1,
      'SET TRANSACTION READ ONLY',
    );
    expect(manager.query).toHaveBeenCalledTimes(2);
    expect(result.data.transactionCount).toBe(0);
  });
  it('refuses inverted ranges before querying the database', async () => {
    const source = { transaction: jest.fn() };
    await expect(
      new DayBookService(source as any).getDayBook({
        from: '2026-10-18',
        to: '2026-10-01',
      }),
    ).rejects.toThrow('From date');
    expect(source.transaction).not.toHaveBeenCalled();
  });
  it.each(['2026-02-30', '2026-10-01T12:00:00Z', '10/12/2026', 'bad'])(
    'rejects invalid or ambiguous calendar date %s',
    async (from) => {
      expect(
        (
          await validate(
            plainToInstance(DayBookQueryDto, { from, to: '2026-10-18' }),
          )
        ).length,
      ).toBeGreaterThan(0);
    },
  );
  it('uses all eight transaction sources and the shop customer-party column', () => {
    for (const table of [
      'brokerage_sales',
      'brokerage_purchases',
      'supply_sales',
      'supply_purchases',
      'wastage_sales',
      'wastage_purchases',
      'shop_sales',
      'shop_purchases',
    ])
      expect(DAY_BOOK_TRANSACTIONS_SQL).toContain('FROM ' + table);
    expect(DAY_BOOK_TRANSACTIONS_SQL).toContain('t.customer_party_id');
    expect(DAY_BOOK_TRANSACTIONS_SQL).toContain('<= $2::date');
  });
});

describe('Day book period payments', () => {
  const balance = (overrides: any = {}) => ({
    partyId: 'party',
    departmentId: 'dept',
    partyName: 'Customer',
    departmentName: 'Supply',
    openingBalance: '-100',
    periodDebit: '50',
    periodCredit: '30',
    closingBalance: '-120',
    currentBalance: '-90',
    ...overrides,
  });
  const entry = (overrides: any = {}) => ({
    id: 'payment',
    date: '2026-09-03',
    departmentId: 'dept',
    departmentName: 'Supply',
    partyId: 'party',
    partyName: 'Customer',
    sourceType: 'payment',
    sourceId: 'receipt',
    entryType: 'credit',
    amount: '30',
    notes: 'received',
    ...overrides,
  });
  it('includes later payments in period movement and closing without substituting the latest balance', () => {
    const report = buildDayBook(
      { from: '2026-09-01', to: '2026-09-30' },
      [transaction({ totalAmount: '50', outstanding: '50' })] as any,
      [balance()],
      [
        entry({
          id: 'sale',
          sourceType: 'sale',
          entryType: 'debit',
          amount: '50',
        }),
        entry(),
      ] as any,
    );
    expect(report.parties[0]).toMatchObject({
      sales: '50.00',
      paymentsReceived: '30.00',
      paymentsPaid: '0.00',
      periodNet: '-20.00',
      closingBalance: '-120',
      currentBalance: '-90',
    });
    expect(report.summary).toMatchObject({
      paymentsReceived: '30.00',
      periodReceivable: '20.00',
      closingReceivable: '120.00',
      currentReceivable: '90.00',
    });
    expect(report.activity.map((r) => r.runningBalance)).toEqual([
      '-150.00',
      '-120.00',
    ]);
  });
  it('includes payment-only parties and nets split postings, edits and reversals once', () => {
    const ledger = [
      entry({ amount: '20' }),
      entry({ id: 'split', amount: '10' }),
      entry({ id: 'reversal', amount: '30', entryType: 'debit' }),
      entry({ id: 'replacement', amount: '45' }),
      entry({ id: 'paid', sourceId: 'out', amount: '5', entryType: 'debit' }),
    ];
    const report = buildDayBook(
      { from: '2026-09-01', to: '2026-09-30' },
      [],
      [
        balance({
          periodDebit: '35',
          periodCredit: '75',
          closingBalance: '-60',
        }),
      ],
      ledger as any,
    );
    expect(report.partyCount).toBe(1);
    expect(report.transactionCount).toBe(0);
    expect(report.summary).toMatchObject({
      paymentsReceived: '45.00',
      paymentsPaid: '5.00',
      periodPayable: '40.00',
    });
    expect(report.activity.at(-1)?.runningBalance).toBe('-60.00');
  });
  it('includes payments made on the sale once alongside separate later receipts', () => {
    const report = buildDayBook(
      { from: '2026-09-01', to: '2026-09-30' },
      [
        transaction({ totalAmount: '50', settled: '10', outstanding: '40' }),
      ] as any,
      [balance()],
      [
        entry({ sourceType: 'sale', amount: '10' }),
        entry({ amount: '30' }),
      ] as any,
    );
    expect(report.summary.paymentsReceived).toBe('40.00');
    expect(report.parties[0].paymentsReceived).toBe('40.00');
  });
});

describe('Party-only day book summary', () => {
  it('keeps trading parties only, sums weights exactly and includes their payments but no raw details', () => {
    const rows = [
      transaction({
        quantityKg: '0.101',
        totalAmount: '100',
        outstanding: '100',
      }),
      transaction({
        id: 's2',
        quantityKg: '0.202',
        totalAmount: '50',
        outstanding: '50',
      }),
    ];
    const balances = [
      {
        partyId: 'party',
        partyName: 'Customer',
        departmentId: 'dept',
        openingBalance: '1000',
        periodDebit: '150',
        periodCredit: '30',
        closingBalance: '880',
        currentBalance: '700',
      },
      {
        partyId: 'payment-only',
        partyName: 'Excluded',
        departmentId: 'dept',
        openingBalance: '0',
        periodDebit: '0',
        periodCredit: '10',
        closingBalance: '10',
        currentBalance: '10',
      },
    ];
    const ledger = [
      {
        id: 'receipt',
        date: '2026-10-12',
        partyId: 'party',
        departmentId: 'dept',
        sourceId: 'receipt',
        sourceType: 'payment',
        entryType: 'credit',
        amount: '30',
      },
      {
        id: 'excluded',
        partyId: 'payment-only',
        departmentId: 'dept',
        sourceId: 'excluded',
        sourceType: 'payment',
        entryType: 'credit',
        amount: '10',
      },
    ];
    const report = buildDayBookSummary(
      { from: '2026-10-12', to: '2026-10-12' },
      rows as any,
      balances,
      ledger as any,
    );
    expect(report.partyCount).toBe(1);
    expect(report.parties[0]).toMatchObject({
      saleWeightKg: '0.303',
      purchaseWeightKg: '0.000',
      paymentsReceived: '30.00',
      periodReceivable: '120.00',
      periodPayable: '0.00',
      overallPayable: '700.00',
    });
    expect(report.summary).toMatchObject({
      sales: '150.00',
      paymentsReceived: '30.00',
      periodReceivable: '120.00',
      currentPayable: '700.00',
    });
    expect(report).not.toHaveProperty('transactions');
    expect(report).not.toHaveProperty('activity');
  });
  it('consolidates transaction amounts and weights for the same party across departments', () => {
    const report = buildDayBookSummary(
      { from: '2026-10-01', to: '2026-10-18' },
      [
        transaction({ quantityKg: '1.100' }),
        transaction({
          departmentId: 'other',
          kind: 'purchase',
          quantityKg: '2.200',
          totalAmount: '4',
          outstanding: '4',
        }),
      ] as any,
      [
        {
          partyId: 'party',
          partyName: 'Party',
          departmentId: 'all',
          openingBalance: '0',
          periodDebit: '0.10',
          periodCredit: '4',
          closingBalance: '3.90',
          currentBalance: '3.90',
        },
      ],
      [],
    );
    expect(report.partyCount).toBe(1);
    expect(report.parties[0]).toMatchObject({
      sales: '0.10',
      purchases: '4.00',
      saleWeightKg: '1.100',
      purchaseWeightKg: '2.200',
      periodPayable: '3.90',
    });
  });
});
