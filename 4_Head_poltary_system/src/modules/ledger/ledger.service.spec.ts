import { LedgerRepository } from './ledger.repository';
import { LedgerService } from './ledger.service';

describe('LedgerService department party balances', () => {
  const repository = {
    getDepartmentPartyBalances: jest.fn(),
    getPartyBalances: jest.fn(),
    getDepartmentNetProfitPartyIds: jest.fn(),
    findDepartmentNetProfitParty: jest.fn(),
    findDepartmentNetProfitPartyByDepartment: jest.fn(),
    findByParty: jest.fn(),
    findAccountByCode: jest.fn(),
    saveEntries: jest.fn(),
  } as unknown as jest.Mocked<LedgerRepository>;
  const service = new LedgerService(repository);

  beforeEach(() => jest.clearAllMocks());

  it('rejects an unbalanced post before persisting anything', async () => {
    await expect(
      service.post([
        {
          departmentId: 'department-1',
          accountCode: 'cash',
          entryType: 'debit',
          amount: '100.00',
          entryDate: new Date(),
          sourceType: 'payment',
          sourceId: '11111111-1111-4111-8111-111111111111',
        },
        {
          departmentId: 'department-1',
          accountCode: 'revenue',
          entryType: 'credit',
          amount: '99.99',
          entryDate: new Date(),
          sourceType: 'payment',
          sourceId: '11111111-1111-4111-8111-111111111111',
        },
      ]),
    ).rejects.toThrow('Unbalanced ledger posting');
    expect(repository.saveEntries).not.toHaveBeenCalled();
  });

  it('separates receivables and payables without netting them together', async () => {
    repository.getDepartmentPartyBalances.mockResolvedValue([
      {
        partyId: 'buyer-1',
        partyName: 'Buyer One',
        partyType: 'buyer',
        balance: '-350.25',
      },
      {
        partyId: 'farm-1',
        partyName: 'Farm One',
        partyType: 'farm',
        balance: '600.50',
      },
      {
        partyId: 'buyer-2',
        partyName: 'Buyer Two',
        partyType: 'buyer',
        balance: '-49.75',
      },
    ]);

    await expect(
      service.getDepartmentPartyBalances('department-1'),
    ).resolves.toEqual({
      departmentId: 'department-1',
      totalReceivable: '400.00',
      totalPayable: '600.50',
      parties: [
        expect.objectContaining({ partyId: 'buyer-1', balance: '-350.25' }),
        expect.objectContaining({ partyId: 'farm-1', balance: '600.50' }),
        expect.objectContaining({ partyId: 'buyer-2', balance: '-49.75' }),
      ],
    });
  });

  it('returns zero totals when the department has no outstanding parties', async () => {
    repository.getDepartmentPartyBalances.mockResolvedValue([]);

    await expect(
      service.getDepartmentPartyBalances('department-1'),
    ).resolves.toEqual({
      departmentId: 'department-1',
      totalReceivable: '0.00',
      totalPayable: '0.00',
      parties: [],
    });
  });

  it.each([
    ['Supply', 'SUPPLY', 'department-supply', '-260488.00'],
    ['Brokerage', 'BROKERAGE', 'department-brokerage', '72000.00'],
    ['Wastage', 'WASTAGE', 'department-wastage', '12500.50'],
    ['Fresh Chicken Shop', 'FRESH_CHICKEN_SHOP', 'department-shop', '-50.25'],
  ])(
    'syncs %s net profit and preserves settlement movement',
    async (_name, _type, departmentId, netProfit) => {
      const netProfitAccountId = `net-profit-${departmentId}`;
      const report = {
        getPartnerAccruals: jest.fn().mockResolvedValue([]),
        getDepartmentProfitLoss: jest.fn().mockResolvedValue([
          { departmentId, netProfit },
        ]),
      };
      const scopedRepository = {
        ...repository,
        getDepartmentPartyBalances: jest.fn().mockResolvedValue([
          {
            partyId: netProfitAccountId,
            partyName: `${_name} Net Profit`,
            partyType: 'department_net_profit',
            balance: '125.00',
          },
          {
            partyId: 'ordinary-party',
            partyName: 'Ordinary party',
            partyType: 'buyer',
            balance: '25.00',
          },
        ]),
      } as unknown as jest.Mocked<LedgerRepository>;
      const scopedService = new LedgerService(scopedRepository, report as never);

      const result = await scopedService.getDepartmentPartyBalances(departmentId);

      expect(result.parties).toEqual([
        expect.objectContaining({
          partyId: netProfitAccountId,
          balance: (Number(netProfit) + 125).toFixed(2),
          netProfit,
          settlementAdjustment: '125.00',
        }),
        expect.objectContaining({ partyId: 'ordinary-party', balance: '25.00' }),
      ]);
      expect(report.getDepartmentProfitLoss).toHaveBeenCalledWith(
        undefined,
        undefined,
        departmentId,
      );
    },
  );

  it.each([
    ['supply', 'department-supply', '-260488.00'],
    ['brokerage', 'department-brokerage', '72000.00'],
    ['wastage', 'department-wastage', '12500.50'],
    ['shop', 'department-shop', '-50.25'],
  ])(
    'returns the synchronized %s account balance to party lists',
    async (_name, departmentId, netProfit) => {
      repository.getPartyBalances.mockResolvedValue([
        { partyId: `net-profit-${departmentId}`, balance: '125.00' },
      ] as never);
      repository.getDepartmentNetProfitPartyIds.mockResolvedValue([
        { partyId: `net-profit-${departmentId}`, departmentId },
      ]);
      const reports = {
        getPartnerAccruals: jest.fn().mockResolvedValue([]),
        getDepartmentProfitLoss: jest.fn().mockResolvedValue([
          { departmentId, netProfit },
        ]),
      };
      const service = new LedgerService(repository, reports as never);

      const balances = await service.getPartyBalances(
        [`net-profit-${departmentId}`],
        departmentId,
      );

      expect(balances.get(`net-profit-${departmentId}`)).toBe(
        (Number(netProfit) + 125).toFixed(2),
      );
    },
  );

  it('shows daily P&L and settlement entries in date order for a net profit statement', async () => {
    repository.findDepartmentNetProfitParty.mockResolvedValue([
      { partyId: 'net-profit-party', departmentId: 'department-1' },
    ]);
    repository.findByParty.mockResolvedValue([
      {
        id: 'settlement',
        entryDate: '2026-12-31',
        entryType: 'credit',
        amount: '88.00',
      },
    ] as never);
    const reports = {
      getDepartmentNetProfitByDay: jest.fn().mockResolvedValue([
        { date: '2026-12-30', netProfit: '-100.00' },
        { date: '2026-12-31', netProfit: '-260388.00' },
      ]),
      getPartnerAccruals: jest.fn().mockResolvedValue([]),
    };
    const service = new LedgerService(repository, reports as never);

    const statement = await service.getPartyStatement('net-profit-party');

    expect(statement.closingBalance).toBe('-260400.00');
    expect(statement.entries[0]).toEqual(
      expect.objectContaining({
        sourceType: 'calculated_net_profit',
        entryType: 'debit',
        amount: '100.00',
        runningBalance: '-100.00',
      }),
    );
    expect(statement.entries[1]).toEqual(
      expect.objectContaining({
        sourceType: 'calculated_net_profit',
        amount: '260388.00',
        runningBalance: '-260488.00',
      }),
    );
    expect(statement.entries[2]).toEqual(
      expect.objectContaining({ runningBalance: '-260400.00' }),
    );
  });

  it('returns the department net profit account closing balance for the requested dates', async () => {
    repository.findDepartmentNetProfitPartyByDepartment.mockResolvedValue([
      { partyId: 'net-profit-party' },
    ]);
    repository.findDepartmentNetProfitParty.mockResolvedValue([
      { partyId: 'net-profit-party', departmentId: 'department-1' },
    ]);
    repository.findByParty.mockResolvedValue([
      {
        id: 'settlement',
        entryDate: '2026-12-31',
        entryType: 'credit',
        amount: '88.00',
      },
    ] as never);
    const reports = {
      getDepartmentNetProfitByDay: jest
        .fn()
        .mockResolvedValue([{ date: '2026-12-31', netProfit: '-260488.00' }]),
      getPartnerAccruals: jest.fn().mockResolvedValue([]),
    };
    const service = new LedgerService(repository, reports as never);

    await expect(
      service.getDepartmentNetProfitAccountBalance(
        'department-1',
        '2026-12-31',
        '2026-12-31',
      ),
    ).resolves.toBe('-260400.00');
    expect(repository.findByParty).toHaveBeenCalledWith(
      'net-profit-party',
      new Date('2026-12-31'),
      new Date('2026-12-31'),
    );
  });

  it('uses the same credit-positive and debit-negative convention for opening balances', async () => {
    repository.findByParty.mockResolvedValue([
      {
        id: 'opening-entry',
        sourceType: 'opening_balance',
        entryType: 'debit',
        amount: '34034155.00',
      },
      {
        id: 'payment-entry',
        sourceType: 'payment',
        entryType: 'debit',
        amount: '55533.00',
      },
    ] as never);

    const statement = await service.getPartyStatement('shafique-party');

    expect(statement.entries.map((entry) => entry.runningBalance)).toEqual([
      '-34034155.00',
      '-34089688.00',
    ]);
    expect(statement.closingBalance).toBe('-34089688.00');
  });
});
