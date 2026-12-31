import { BrokerageService } from './brokerage.service';
import { BrokeragePurchase } from './entities/brokerage-purchase.entity';
import { BrokerageSale } from './entities/brokerage-sale.entity';
import { LedgerService } from '../ledger/ledger.service';

describe('Brokerage transaction amendments', () => {
  let service: BrokerageService,
    row: any,
    manager: any,
    ledger: any,
    inventory: any;
  beforeEach(async () => {
    row = {
      id: 'record',
      departmentId: 'brokerage',
      partyId: 'party',
      quantityKg: '10.000',
      ratePerKg: '100.00',
      totalAmount: '1000.00',
      amountPaid: '400.00',
      amountReceived: '400.00',
      paymentMethod: 'cash',
      cashAccountId: 'admin',
      purchaseDate: '2026-10-01',
      saleDate: '2026-10-01',
      status: 'active',
      commissionPerKg: '20.00',
      commissionAmount: '200.00',
      destinationType: 'external',
    };
    manager = {
      findOne: jest.fn(async (entity) =>
        [BrokeragePurchase, BrokerageSale].includes(entity) ? row : null,
      ),
      update: jest.fn(),
      delete: jest.fn(),
      save: jest.fn(async (_entity, value) => value),
    };
    ledger = {
      reverseSource: jest.fn(),
      post: jest.fn(),
      getAdminCashAccountId: jest.fn().mockResolvedValue('admin'),
    };
    inventory = {
      reverseSourceMovement: jest.fn(),
      amendSourceMovement: jest.fn().mockResolvedValue({ currentWac: 80 }),
      applyPurchaseIn: jest.fn(),
      applySaleOut: jest.fn().mockResolvedValue({ currentWac: 80 }),
    };
    service = new BrokerageService(
      {} as any,
      {
        findByType: jest.fn(async (type) => ({
          id: type === 'BROKERAGE' ? 'brokerage' : 'supply',
        })),
      } as any,
      inventory,
      ledger,
      { transaction: jest.fn(async (work) => work(manager)) } as any,
    );
    await service.onModuleInit();
  });
  it('recalculates totals, outstanding payable and ledger for a purchase edit', async () => {
    await service.updatePurchase(
      'record',
      { ratePerKg: 120, amountPaid: 500, cashAccountId: 'admin' },
      'actor',
    );
    expect(row).toMatchObject({
      totalAmount: '1200.00',
      amountPaid: '500.00',
      outstandingAmount: '700.00',
      updatedBy: 'actor',
    });
    expect(ledger.reverseSource).toHaveBeenCalledWith(
      'purchase',
      'record',
      'actor',
      manager,
    );
    expect(ledger.post).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          accountCode: 'cogs',
          entryType: 'debit',
          amount: '1200.00',
        }),
        expect.objectContaining({
          accountCode: 'cash',
          cashAccountId: 'admin',
          entryType: 'credit',
          amount: '500.00',
        }),
        expect.objectContaining({
          accountCode: 'accounts_payable',
          partyId: 'party',
          amount: '700.00',
        }),
      ],
      manager,
    );
    expect(inventory.amendSourceMovement).toHaveBeenCalled();
  });
  it.each([undefined, 1278900, 0])('converts a paid purchase to full credit despite stale paid amount %s', async (amountPaid) => {
    Object.assign(row, { quantityKg: '3675.000', ratePerKg: '348.00', totalAmount: '1278900.00', amountPaid: '1278900.00' });
    await service.updatePurchase('record', { paymentMethod: 'credit', amountPaid }, 'actor');
    expect(row).toMatchObject({ paymentMethod: 'credit', amountPaid: '0.00', outstandingAmount: '1278900.00', cashAccountId: null, bankAccountId: null });
    expect(ledger.reverseSource).toHaveBeenCalledWith('purchase', 'record', 'actor', manager);
    expect(ledger.post).toHaveBeenCalledWith([
      expect.objectContaining({ accountCode: 'cogs', entryType: 'debit', amount: '1278900.00', entryDate: new Date('2026-10-01') }),
      expect.objectContaining({ accountCode: 'accounts_payable', partyId: 'party', entryType: 'credit', amount: '1278900.00' }),
    ], manager);
  });
  it('restores cash and exposes the October 28 payable in the party statement across repeated edits', async () => {
    Object.assign(row, { quantityKg: '3675.000', ratePerKg: '348.00', totalAmount: '1278900.00', amountPaid: '1278900.00', purchaseDate: '2026-10-28' });
    const journal: any[] = [];
    const realLedger = new LedgerService({
      adminCashAccountId: async () => 'admin',
      findAccountByCode: async (code: string) => ({ id: code, code }),
      saveEntries: async (entries: any[]) => journal.push(...entries.map(e => ({ ...e, account: { code: e.accountId } }))),
      findBySource: async () => [...journal],
      findByParty: async (partyId: string) => journal.filter(e => e.partyId === partyId),
    } as any);
    (service as any).ledgerService = realLedger;
    await realLedger.post([
      { departmentId: 'brokerage', accountCode: 'cogs', entryType: 'debit', amount: '1278900.00', sourceType: 'purchase', sourceId: 'record', entryDate: new Date('2026-10-28') },
      { departmentId: 'brokerage', accountCode: 'cash', entryType: 'credit', amount: '1278900.00', sourceType: 'purchase', sourceId: 'record', entryDate: new Date('2026-10-28') },
    ]);
    const cash = () => journal.filter(e => e.accountId === 'cash').reduce((sum, e) => sum + (e.entryType === 'debit' ? 1 : -1) * Number(e.amount), 0);
    const before = cash();
    for (let edit = 0; edit < 2; edit++) {
      await service.updatePurchase('record', { paymentMethod: 'credit', amountPaid: 1278900 }, 'actor');
      expect(cash() - before).toBe(1278900);
      const statement = await realLedger.getPartyStatement('party', '2026-10-28', '2026-10-28');
      expect(statement.closingBalance).toBe('1278900.00');
      expect(statement.entries).toEqual(expect.arrayContaining([expect.objectContaining({ partyId: 'party', entryDate: '2026-10-28', accountId: 'accounts_payable', amount: '1278900.00' })]));
    }
  });
  it('updates sales and bank receipts without retaining a stale cash account', async () => {
    await service.updateSale(
      'record',
      {
        ratePerKg: 120,
        amountReceived: 600,
        paymentMethod: 'bank',
        bankAccountId: 'bank',
        bankTransactionMethod: 'app',
      },
      'actor',
    );
    expect(row).toMatchObject({
      totalAmount: '1200.00',
      amountReceived: '600.00',
      outstandingAmount: '600.00',
      cashAccountId: null,
      bankAccountId: 'bank',
      commissionPerKg: '40.00',
      commissionAmount: '400.00',
    });
    expect(ledger.post).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: 'bank',
          entryType: 'debit',
          amount: '600.00',
          bankAccountId: 'bank',
        }),
      ]),
      manager,
    );
  });
  it('moves only dates without reversing funds or requiring legacy account selections', async () => {
    row.cashAccountId = null;
    await service.updatePurchase(
      'record',
      { purchaseDate: '2026-10-11' },
      'actor',
    );
    expect(ledger.reverseSource).not.toHaveBeenCalled();
    expect(inventory.reverseSourceMovement).not.toHaveBeenCalled();
    expect(row.cashAccountId).toBeNull();
  });
  it('preserves financed purchases when only the date changes', async () => {
    row.financedAmount = '600.00';
    row.outstandingAmount = '0.00';
    await service.updatePurchase(
      'record',
      { purchaseDate: '2026-10-12' },
      'actor',
    );
    expect(row.financedAmount).toBe('600.00');
    expect(row.outstandingAmount).toBe('0.00');
    expect(row.amountPaid).toBe('400.00');
    expect(inventory.amendSourceMovement).not.toHaveBeenCalled();
    expect(ledger.post).not.toHaveBeenCalled();
  });
  it('amends purchase stock by its new quantity instead of cancelling consumed stock', async () => {
    await service.updatePurchase('record', { quantityKg: 12 }, 'actor');
    expect(inventory.reverseSourceMovement).not.toHaveBeenCalled();
    expect(inventory.amendSourceMovement).toHaveBeenCalledWith(
      'brokerage',
      'purchase',
      'record',
      12,
      100,
      expect.any(Date),
      manager,
    );
  });
  it('rejects cancelled transactions and overpayments before posting', async () => {
    row.status = 'cancelled';
    await expect(
      service.updateSale('record', { amountReceived: 100 }),
    ).rejects.toThrow('Cancelled');
    row.status = 'active';
    await expect(
      service.updatePurchase('record', { amountPaid: 2000 }),
    ).rejects.toThrow('cannot exceed');
    expect(ledger.post).not.toHaveBeenCalled();
  });
  it('cancels sales using the original source ledger and stock', async () => {
    await service.deleteSale('record', 'actor');
    expect(ledger.reverseSource).toHaveBeenCalledWith(
      'sale',
      'record',
      'actor',
      manager,
    );
    expect(manager.update).toHaveBeenCalledWith(
      BrokerageSale,
      'record',
      expect.objectContaining({ status: 'cancelled', cancelledBy: 'actor' }),
    );
  });
});
