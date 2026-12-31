import { InvestorManagementService } from './investor-management.service';
import { LedgerService } from '../ledger/ledger.service';
import { Investor, InvestorStatus, InvestorType } from './entities/investor.entity';
import { InvestorCapitalTransaction } from './entities/investor-capital-transaction.entity';
import { Department } from '../departments/entities/department.entity';
import { Party } from '../parties/entities/party.entity';
import { InvestorAccountAction as Action } from './dto/investor.dto';
import { InvestorCapitalTransactionType as Type } from './entities/investor-capital-transaction.entity';
import { InvestorManagementController } from './investor-management.controller';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';

describe('Investor statement corrections (isolated journal)', () => {
  function setup() {
    let journal: any[] = [], rows: any[] = [];
    let counter = 0;
    const net = (code: string, party?: string) => journal.filter(e => e.accountId === code && (!party || e.partyId === party)).reduce((s, e) => s + Number(e.amount) * (e.entryType === 'credit' ? 1 : -1), 0);
    const manager: any = {
      findOne: async (entity: any, opts: any) => {
        if (entity === Investor) return opts.where.id === 'investor' ? { id: 'investor', partyId: 'party', status: InvestorStatus.ACTIVE, investorType: InvestorType.BROTHER } : null;
        if (entity === Department) return opts.where.id === 'bad' ? null : { id: opts.where.id };
        if (entity === Party) return { id: opts.where.id, name: 'Farm', partyType: 'farm' };
        return rows.find(r => r.id === opts.where.id && r.investorId === opts.where.investorId && !r.deletedAt) ?? null;
      },
      create: (_entity: any, value: any) => value,
      save: async (_entity: any, value: any) => { const row = { id: `tx-${++counter}`, ...value }; rows.push(row); return row; },
      update: async (_entity: any, id: string, value: any) => Object.assign(rows.find(r => r.id === id), value),
      softDelete: async (_entity: any, id: string) => { rows.find(r => r.id === id).deletedAt = new Date(); },
      query: async (sql: string) => [{ balance: String(sql.includes('account.code') ? 100000 + net('accounts_payable', 'farm') : net('investor_capital', 'party')) }],
    };
    const ledger = new LedgerService({
      adminCashAccountId: async () => 'admin', findAccountByCode: async (code: string) => ({ id: code }),
      saveEntries: async (entries: any[]) => journal.push(...entries.map(e => ({ ...e, account: { code: e.accountId } }))),
      findBySource: async (_type: string, id: string) => journal.filter(e => e.sourceId === id),
    } as any);
    const source: any = { transaction: async (_isolation: any, work: any) => {
      const snapshot = structuredClone({ rows, journal });
      try { return await work(manager); } catch (error) { rows = snapshot.rows; journal = snapshot.journal; throw error; }
    } };
    const service = new InvestorManagementService(source, ledger, {} as any);
    const body: any = { action: Action.PROFIT, amount: '100.00', transactionDate: '2026-10-31', departmentId: 'brokerage' };
    return { service, body, net, rows: () => rows, journal: () => journal };
  }

  it('updates amount, date, department and notes atomically, then deletes without leaving cash or profit effects', async () => {
    const h = setup();
    const original = await h.service.recordAccountTransaction('investor', h.body, 'owner');
    const replacement = await h.service.updateAccountTransaction('investor', original.id, { ...h.body, amount: '250.00', departmentId: 'supply', transactionDate: '2026-11-01', notes: 'Corrected' }, 'owner');
    expect(replacement).toMatchObject({ amount: '250.00', transactionDate: '2026-11-01', departmentId: 'supply', notes: 'Corrected' });
    expect(h.net('investor_capital')).toBe(250);
    expect(h.net('operating_expense')).toBe(-250);
    expect(h.rows().find(r => r.id === original.id).deletedAt).toBeTruthy();
    expect(h.journal().filter(e => e.departmentId === 'brokerage').reduce((s, e) => s + (e.accountId === 'operating_expense' ? Number(e.amount) * (e.entryType === 'debit' ? 1 : -1) : 0), 0)).toBe(0);
    await expect(h.service.deleteAccountTransaction('investor', original.id, 'owner')).rejects.toThrow('Active investor transaction');
    await h.service.deleteAccountTransaction('investor', replacement.id, 'owner');
    expect(h.net('investor_capital')).toBe(0);
    expect(h.net('operating_expense')).toBe(0);
    expect(h.net('cash')).toBe(0);
  });

  it.each([Action.DEPOSIT, Action.WITHDRAWAL, Action.PROFIT, Action.LOSS, Action.FARM_TRANSFER])('updates and deletes %s including fund/farm effects', async action => {
    const h = setup();
    await h.service.recordAccountTransaction('investor', { ...h.body, amount: '1000.00' }, 'owner');
    const dto: any = { ...h.body, action, paymentMethod: 'cash', cashAccountId: 'admin', ...(action === Action.FARM_TRANSFER ? { farmPartyId: 'farm' } : {}) };
    const first = await h.service.recordAccountTransaction('investor', dto, 'owner');
    const second = await h.service.updateAccountTransaction('investor', first.id, { ...dto, amount: '150.00', ...(action === Action.DEPOSIT || action === Action.WITHDRAWAL ? { paymentMethod: 'bank', bankAccountId: 'bank', bankTransactionMethod: 'app', cashAccountId: undefined, appReference: 'ABC' } : {}) }, 'owner');
    const sign = [Action.WITHDRAWAL, Action.LOSS].includes(action) ? -1 : 1;
    expect(h.net('investor_capital')).toBe(1000 + sign * 150);
    expect(h.net('cash')).toBe(0);
    if ([Action.DEPOSIT, Action.WITHDRAWAL].includes(action)) expect(h.net('bank')).toBe(-sign * 150);
    if (action === Action.FARM_TRANSFER) expect(h.net('accounts_payable', 'farm')).toBe(-150);
    await h.service.deleteAccountTransaction('investor', second.id, 'owner');
    expect(h.net('investor_capital')).toBe(1000);
    expect(h.net('cash')).toBe(0); expect(h.net('bank')).toBe(0); expect(h.net('accounts_payable', 'farm')).toBe(0);
  });

  it.each([Type.ADDITIONAL_INVESTMENT, Type.CAPITAL_REFUND])('supports legacy %s rows', async transactionType => {
    const h = setup();
    await h.service.recordAccountTransaction('investor', { ...h.body, amount: '1000.00' }, 'owner');
    const dto: any = { ...h.body, paymentMethod: 'cash', cashAccountId: 'admin', transactionType };
    const row = transactionType === Type.CAPITAL_REFUND
      ? await h.service.recordWithdrawal('investor', dto, 'owner') : await h.service.recordInvestment('investor', dto, 'owner');
    await h.service.deleteAccountTransaction('investor', row.id, 'owner');
    expect(h.net('investor_capital')).toBe(1000); expect(h.net('cash')).toBe(0);
  });

  it('rolls back reversal and removal on invalid replacement and prevents cross-investor changes', async () => {
    const h = setup(); const row = await h.service.recordAccountTransaction('investor', h.body, 'owner');
    const snapshot = JSON.stringify({ rows: h.rows(), journal: h.journal() });
    await expect(h.service.updateAccountTransaction('investor', row.id, { ...h.body, departmentId: 'bad' }, 'owner')).rejects.toThrow('Active department');
    expect(JSON.stringify({ rows: h.rows(), journal: h.journal() })).toBe(snapshot);
    await expect(h.service.deleteAccountTransaction('other-investor', row.id, 'owner')).rejects.toThrow('Investor not found');
    expect(h.net('investor_capital')).toBe(100);
  });

  it('restricts both mutation routes to the owner/admin', () => {
    expect(Reflect.getMetadata(ROLES_KEY, InvestorManagementController.prototype.updateTransaction)).toEqual(['owner']);
    expect(Reflect.getMetadata(ROLES_KEY, InvestorManagementController.prototype.deleteTransaction)).toEqual(['owner']);
  });
});
