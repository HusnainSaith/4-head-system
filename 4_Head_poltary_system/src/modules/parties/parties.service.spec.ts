import { DataSource, EntityManager } from 'typeorm';
import { LedgerService } from '../ledger/ledger.service';
import {
  PartyPaymentDirection,
  PartyPaymentMethod,
} from './dto/record-party-payment.dto';
import { PartiesRepository } from './parties.repository';
import { PartiesService } from './parties.service';
import { PartyTypeEnum } from '../../common/types/party-type.enum';

describe('PartiesService department payment validation', () => {
  const repository = {
    findById: jest.fn(),
  } as unknown as jest.Mocked<PartiesRepository>;
  const ledger = {
    getPartyDepartmentBalance: jest.fn(),
    post: jest.fn(),
    reverseSource: jest.fn(),
  } as unknown as jest.Mocked<LedgerService>;
  const dataSource = {
    transaction: jest.fn(),
    getRepository: jest.fn(),
  } as unknown as jest.Mocked<DataSource>;
  const service = new PartiesService(repository, ledger, dataSource);
  const payment = {
    departmentId: 'department-1',
    amount: 100,
    direction: PartyPaymentDirection.RECEIVED,
    paymentDate: '2026-07-13',
    paymentMethod: PartyPaymentMethod.CASH,
    cashAccountId: '00000000-0000-4000-8000-000000000020',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    repository.findById.mockResolvedValue({
      id: 'party-1',
      name: 'Test Party',
      primaryDepartmentId: null,
      linkedDepartmentId: null,
    } as never);
  });

  it('records money paid to a negative party as an additional advance', async () => {
    ledger.getPartyDepartmentBalance.mockResolvedValue('-300.00');
    const paymentRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'payment-1', ...value })),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          getRepository: () => paymentRepository,
        } as unknown as EntityManager),
    );

    await expect(
      service.recordPayment('party-1', {
        ...payment,
        direction: PartyPaymentDirection.PAID,
      }),
    ).resolves.toMatchObject({ success: true });
    expect(ledger.post).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: 'accounts_receivable',
          partyId: 'party-1',
          entryType: 'debit',
        }),
        expect.objectContaining({
          accountCode: 'cash',
          entryType: 'credit',
        }),
      ]),
      expect.anything(),
    );
  });

  it('rejects direct cash payments to a department net profit account', async () => {
    repository.findById.mockResolvedValue({
      id: 'net-profit-1',
      partyType: PartyTypeEnum.DEPARTMENT_NET_PROFIT,
    } as never);
    await expect(
      service.recordPayment('net-profit-1', payment),
    ).rejects.toThrow('Net profit accounts can only be changed through party settlements');
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('increases a positive payable balance when money is received', async () => {
    ledger.getPartyDepartmentBalance.mockResolvedValue('9026.00');
    const paymentRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'payment-1', ...value })),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          getRepository: () => paymentRepository,
        } as unknown as EntityManager),
    );

    await expect(
      service.recordPayment('party-1', {
        ...payment,
        amount: 40000,
      }),
    ).resolves.toMatchObject({ success: true });

    expect(ledger.post).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          accountCode: 'cash',
          entryType: 'debit',
          amount: '40000.00',
        }),
        expect.objectContaining({
          accountCode: 'accounts_payable',
          partyId: 'party-1',
          entryType: 'credit',
          amount: '40000.00',
        }),
      ],
      expect.anything(),
    );
  });

  it('records a zero-balance payment as an advance', async () => {
    ledger.getPartyDepartmentBalance.mockResolvedValue('0.00');
    const paymentRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'payment-1', ...value })),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          getRepository: () => paymentRepository,
        } as unknown as EntityManager),
    );

    await expect(
      service.recordPayment('party-1', {
        ...payment,
        direction: PartyPaymentDirection.PAID,
      }),
    ).resolves.toMatchObject({ success: true });

    expect(ledger.post).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: 'accounts_receivable',
          entryType: 'debit',
          amount: '100.00',
        }),
      ]),
      expect.anything(),
    );
  });

  it('records payment overages as an advance receivable', async () => {
    ledger.getPartyDepartmentBalance.mockResolvedValue('99.99');
    const paymentRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'payment-1', ...value })),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          getRepository: () => paymentRepository,
        } as unknown as EntityManager),
    );

    await expect(
      service.recordPayment('party-1', {
        ...payment,
        amount: 100,
        direction: PartyPaymentDirection.PAID,
      }),
    ).resolves.toMatchObject({ success: true });
    expect(ledger.post).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: 'accounts_payable',
          amount: '99.99',
        }),
        expect.objectContaining({
          accountCode: 'accounts_receivable',
          amount: '0.01',
        }),
      ]),
      expect.anything(),
    );
  });

  it('settles an investor opening payable through the normal party workflow', async () => {
    repository.findById.mockResolvedValue({
      id: 'investor-1',
      name: 'Investor',
      partyType: PartyTypeEnum.INVESTOR,
      primaryDepartmentId: 'department-1',
    } as never);
    ledger.getPartyDepartmentBalance.mockResolvedValue('300.00');
    const paymentRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'payment-1', ...value })),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          getRepository: () => paymentRepository,
        } as unknown as EntityManager),
    );

    await expect(
      service.recordPayment(
        'investor-1',
        { ...payment, direction: PartyPaymentDirection.PAID },
        'admin-1',
      ),
    ).resolves.toMatchObject({ success: true });
    expect(ledger.post).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          partyId: 'investor-1',
          accountCode: 'accounts_payable',
          entryType: 'debit',
        }),
      ]),
      expect.anything(),
    );
  });

  it("accepts transactions in either of a party's linked departments", async () => {
    repository.findById.mockResolvedValue({
      id: 'party-1',
      name: 'Shared Shop Owner',
      primaryDepartmentId: 'supply-department',
      linkedDepartmentId: null,
      departments: [
        { id: 'supply-department', name: 'Supply' },
        { id: 'wastage-department', name: 'Wastage' },
      ],
    } as never);
    ledger.getPartyDepartmentBalance.mockResolvedValue('-300.00');
    const paymentRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'payment-1', ...value })),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          getRepository: () => paymentRepository,
        } as unknown as EntityManager),
    );

    await expect(
      service.recordPayment('party-1', {
        ...payment,
        departmentId: 'wastage-department',
      }),
    ).resolves.toMatchObject({ success: true });
    expect(ledger.getPartyDepartmentBalance).toHaveBeenCalledWith(
      'party-1',
      'wastage-department',
    );
    expect(ledger.post).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          departmentId: 'wastage-department',
          partyId: 'party-1',
          entryType: 'credit',
        }),
      ]),
      expect.anything(),
    );
  });
});

describe('PartiesService party-to-party settlement', () => {
  const repository = {
    findById: jest.fn(),
  } as unknown as jest.Mocked<PartiesRepository>;
  const ledger = {
    getPartyDepartmentBalance: jest.fn(),
    post: jest.fn(),
    reverseSource: jest.fn(),
  } as unknown as jest.Mocked<LedgerService>;
  const dataSource = {
    transaction: jest.fn(),
    getRepository: jest.fn(),
  } as unknown as jest.Mocked<DataSource>;
  const service = new PartiesService(repository, ledger, dataSource);
  const dto = {
    payablePartyId: 'payable-party',
    receivablePartyId: 'receivable-party',
    departmentId: 'department-1',
    settlementAmount: 250,
    settlementDate: '2026-07-01',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    repository.findById
      .mockResolvedValueOnce({ id: dto.payablePartyId, name: 'Farm' } as never)
      .mockResolvedValueOnce({ id: dto.receivablePartyId, name: 'Buyer' } as never);
    ledger.getPartyDepartmentBalance
      .mockResolvedValueOnce('500.00')
      .mockResolvedValueOnce('-300.00');
  });

  it('reduces a positive payable and a negative receivable without cash or bank entries', async () => {
    const settlementRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'settlement-1', ...value })),
      findOneOrFail: jest.fn(async () => ({ id: 'settlement-1' })),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (manager: EntityManager) => Promise<unknown>) =>
        callback({
          query: jest.fn().mockResolvedValue([
            { id: dto.payablePartyId, name: 'Farm', linkedToDepartment: true },
            { id: dto.receivablePartyId, name: 'Buyer', linkedToDepartment: true },
          ]),
          getRepository: () => settlementRepository,
        } as unknown as EntityManager),
    );

    await expect(
      service.createPartySettlement(dto, 'admin-1'),
    ).resolves.toMatchObject({ success: true });
    expect(ledger.post).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          accountCode: 'accounts_payable',
          partyId: dto.payablePartyId,
          entryType: 'debit',
          amount: '250.00',
        }),
        expect.objectContaining({
          accountCode: 'accounts_receivable',
          partyId: dto.receivablePartyId,
          entryType: 'credit',
          amount: '250.00',
        }),
      ],
      expect.anything(),
    );
    const entries = (ledger.post as jest.Mock).mock.calls[0][0];
    expect(entries).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ accountCode: 'cash' }),
        expect.objectContaining({ accountCode: 'bank' }),
      ]),
    );
  });

  it('rejects a non-positive transfer amount', async () => {
    await expect(
      service.createPartySettlement(
        { ...dto, settlementAmount: 0 },
        'admin-1',
      ),
    ).rejects.toThrow('Settlement amount must be greater than 0');
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects parties that are not linked to the settlement department', async () => {
    const settlementRepository = { create: jest.fn(), save: jest.fn() };
    (dataSource.transaction as jest.Mock).mockImplementation(async callback =>
      callback({
        query: jest.fn().mockResolvedValue([
          { id: dto.payablePartyId, name: 'Farm', linkedToDepartment: true },
          { id: dto.receivablePartyId, name: 'Buyer', linkedToDepartment: false },
        ]),
        getRepository: () => settlementRepository,
      }),
    );
    await expect(service.createPartySettlement(dto, 'admin-1')).rejects.toThrow(
      'Both settlement parties must be linked to the selected department',
    );
    expect(settlementRepository.save).not.toHaveBeenCalled();
    expect(ledger.post).not.toHaveBeenCalled();
  });

  it('transfers from a linked net profit account through the ordinary ledger settlement path', async () => {
    ledger.getPartyDepartmentBalance
      .mockReset()
      .mockResolvedValueOnce('1000.00')
      .mockResolvedValueOnce('25.00');
    const settlementRepository = {
      create: jest.fn((value) => value),
      save: jest.fn(async (value) => ({ id: 'profit-settlement', ...value })),
      findOneOrFail: jest.fn(async () => ({ id: 'profit-settlement' })),
    };
    (dataSource.transaction as jest.Mock).mockImplementation(async callback =>
      callback({
        query: jest.fn().mockResolvedValue([
          { id: 'net-profit-1', name: 'Brokerage Net Profit', linkedToDepartment: true },
          { id: 'farm-1', name: 'Farm', linkedToDepartment: true },
        ]),
        getRepository: () => settlementRepository,
      }),
    );
    await service.createPartySettlement({
      payablePartyId: 'net-profit-1',
      receivablePartyId: 'farm-1',
      departmentId: dto.departmentId,
      settlementAmount: 125,
    }, 'owner-1');
    expect(ledger.post).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          partyId: 'net-profit-1',
          entryType: 'debit',
          amount: '125.00',
        }),
        expect.objectContaining({
          partyId: 'farm-1',
          entryType: 'credit',
          amount: '125.00',
        }),
      ]),
      expect.anything(),
    );
  });

  it('transfers between two negative parties and keeps notes/reference', async () => {
    ledger.getPartyDepartmentBalance.mockReset();
    ledger.getPartyDepartmentBalance.mockResolvedValueOnce('-22755458.00').mockResolvedValueOnce('-148821625.00');
    const settlementRepository = {
      create: jest.fn(value => value),
      save: jest.fn(async value => ({ id: 'negative-transfer', ...value })),
      findOneOrFail: jest.fn(async () => ({ id: 'negative-transfer' })),
    };
    (dataSource.transaction as jest.Mock).mockImplementation(async callback => callback({
      query: jest.fn().mockResolvedValue([
        { id: dto.payablePartyId, name: 'Farm', linkedToDepartment: true },
        { id: dto.receivablePartyId, name: 'Buyer', linkedToDepartment: true },
      ]),
      getRepository: () => settlementRepository,
    }));
    await service.createPartySettlement({ ...dto, settlementAmount: 16307, reference: '50/8 x321', notes: 'Transfer note' }, 'admin-1');
    expect(settlementRepository.create).toHaveBeenCalledWith(expect.objectContaining({ reference: '50/8 x321', notes: 'Transfer note' }));
    expect(ledger.post).toHaveBeenCalledWith([
      expect.objectContaining({ partyId: dto.payablePartyId, accountCode: 'accounts_receivable', entryType: 'debit', amount: '16307.00' }),
      expect.objectContaining({ partyId: dto.receivablePartyId, accountCode: 'accounts_receivable', entryType: 'credit', amount: '16307.00' }),
    ], expect.anything());
  });

  it('settles the payable and posts the excess as receivable without cash or bank', async () => {
    ledger.getPartyDepartmentBalance.mockReset();
    ledger.getPartyDepartmentBalance
      .mockResolvedValueOnce('274443.00')
      .mockResolvedValueOnce('-20949327.00');
    const settlementRepository = {
      create: jest.fn(value => value),
      save: jest.fn(async value => ({ id: 'excess-settlement', ...value })),
      findOneOrFail: jest.fn(async () => ({ id: 'excess-settlement' })),
    };
    (dataSource.transaction as jest.Mock).mockImplementation(async callback =>
      callback({
        query: jest.fn().mockResolvedValue([
          { id: dto.payablePartyId, name: 'Farm', linkedToDepartment: true },
          { id: dto.receivablePartyId, name: 'Buyer', linkedToDepartment: true },
        ]),
        getRepository: () => settlementRepository,
      }),
    );
    await service.createPartySettlement({ ...dto, settlementAmount: 300000 }, 'admin-1');
    const entries = (ledger.post as jest.Mock).mock.calls[0][0];
    expect(entries).toEqual([
      expect.objectContaining({ partyId: dto.payablePartyId, accountCode: 'accounts_payable', entryType: 'debit', amount: '274443.00' }),
      expect.objectContaining({ partyId: dto.payablePartyId, accountCode: 'accounts_receivable', entryType: 'debit', amount: '25557.00' }),
      expect.objectContaining({ partyId: dto.receivablePartyId, accountCode: 'accounts_receivable', entryType: 'credit', amount: '300000.00' }),
    ]);
    expect(274443 - entries.filter(entry => entry.partyId === dto.payablePartyId).reduce((sum, entry) => sum + Number(entry.amount), 0)).toBe(-25557);
    expect(-20949327 + Number(entries[2].amount)).toBe(-20649327);
    expect(entries.filter(entry => entry.entryType === 'debit').reduce((sum, entry) => sum + Number(entry.amount), 0)).toBe(300000);
  });

  it('deleting an active settlement reverses its ledger before soft deletion', async () => {
    const settlement: any = {
      id: 'settlement-1',
      status: 'active',
      payablePartyId: dto.payablePartyId,
      receivablePartyId: dto.receivablePartyId,
      departmentId: dto.departmentId,
      settlementAmount: '250.00',
      payableParty: { name: 'Farm' },
      receivableParty: { name: 'Buyer' },
    };
    const manager = {
      getRepository: jest.fn().mockReturnValue({
        findOne: jest.fn().mockResolvedValue(settlement),
      }),
      save: jest.fn().mockResolvedValue(settlement),
    };
    (dataSource.transaction as unknown as jest.Mock).mockImplementation(
      async (callback: (value: EntityManager) => Promise<unknown>) =>
        callback(manager as unknown as EntityManager),
    );

    await expect(
      service.deletePartySettlement('settlement-1', 'Entered twice', 'admin-1'),
    ).resolves.toMatchObject({ success: true, data: null });
    expect(ledger.reverseSource).toHaveBeenCalledWith(
      'party_adjustment',
      'settlement-1',
      'admin-1',
      manager,
    );
    expect(settlement).toMatchObject({
      status: 'reversed',
      reversalReason: 'Entered twice',
      reversedBy: 'admin-1',
      updatedBy: 'admin-1',
    });
    expect(settlement.deletedAt).toBeInstanceOf(Date);
  });
});
