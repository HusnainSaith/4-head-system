import { InvestorManagementService } from './investor-management.service';
import { LedgerService } from '../ledger/ledger.service';
import { Investor, InvestorStatus } from './entities/investor.entity';
import { Department } from '../departments/entities/department.entity';
import { InvestorAccountAction } from './dto/investor.dto';
import { sumManualInvestorProfitExpense } from './manual-profit-expense';
import { ExpensesRepository } from '../expenses/expenses.repository';
import { ReportsRepository } from '../reports/reports.repository';
import { ReportsService } from '../reports/reports.service';

describe('Manual investor profit accounting', () => {
  it('reduces department and consolidated profit, credits the party, and pays without a second expense', async () => {
    const journal: any[] = [];
    const transactions: any[] = [];
    const investor = { id: 'investor', partyId: 'nasir', status: InvestorStatus.ACTIVE };
    const balance = () => journal.filter(e => e.partyId === 'nasir').reduce((s, e) => s + (e.entryType === 'credit' ? 1 : -1) * Number(e.amount), 0);
    const manager: any = {
      findOne: async (entity: unknown) => entity === Investor ? investor : entity === Department ? { id: 'supply' } : null,
      create: (_entity: unknown, value: any) => value,
      save: async (_entity: unknown, value: any) => { const row = { id: `tx-${transactions.length}`, ...value }; transactions.push(row); return row; },
      query: jest.fn(async (sql: string, params: any[]) => {
        if (!sql.includes('JOIN investor_capital_transactions')) return [{ balance: String(balance()) }];
        const [department, from, to] = params;
        const codes = sql.includes("'operating_expense','retained_earnings'") ? ['operating_expense', 'retained_earnings'] : ['retained_earnings'];
        const total = journal.filter(e => codes.includes(e.accountId) && (!department || e.departmentId === department) && e.sourceType === 'investor_capital' && transactions.some(t => t.id === e.sourceId && t.transactionType === 'manual_profit') && (!from || e.entryDate >= from) && (!to || (sql.includes('le.entry_date < ') ? e.entryDate < to : e.entryDate <= to))).reduce((s, e) => s + (e.entryType === 'debit' ? 1 : -1) * Number(e.amount), 0);
        return [{ total: String(total) }];
      }),
    };
    const ledger = new LedgerService({
      adminCashAccountId: async () => 'cash',
      findAccountByCode: async (code: string) => ({ id: code }),
      saveEntries: async (entries: any[]) => journal.push(...entries),
      findByParty: async (id: string) => journal.filter(e => e.partyId === id),
    } as any);
    const service = new InvestorManagementService({ transaction: async (_isolation: unknown, work: any) => work(manager) } as any, ledger, {} as any);
    const tx = await service.recordAccountTransaction('investor', { action: InvestorAccountAction.PROFIT, amount: '10000.00', departmentId: 'supply', transactionDate: '2026-10-31' }, 'admin');
    expect(tx).toMatchObject({ balanceBefore: '0.00', balanceAfter: '10000.00' });
    expect(journal).toHaveLength(2);
    expect(journal.some(e => ['cash', 'bank', 'retained_earnings'].includes(e.accountId))).toBe(false);
    expect((await ledger.getPartyStatement('nasir')).closingBalance).toBe('10000.00');
    expect(await sumManualInvestorProfitExpense(manager, 'supply', '2026-10-01', '2026-10-31')).toBe(10000);
    expect(await sumManualInvestorProfitExpense(manager, 'brokerage', '2026-10-01', '2026-10-31')).toBe(0);
    expect(await sumManualInvestorProfitExpense(manager, 'supply', '2026-11-01', '2026-11-30')).toBe(0);
    const builder: any = {};
    for (const method of ['select', 'where', 'andWhere']) builder[method] = () => builder;
    builder.getRawOne = async () => ({ sum: '2000.00' });
    const expenseRepo: any = { manager, createQueryBuilder: () => builder };
    expect(await new ExpensesRepository(expenseRepo, {} as any).sumTotal('supply', '2026-10-01', '2026-10-31')).toBe('12000.00');
    const reportsRepo: any = Object.create(ReportsRepository.prototype);
    reportsRepo.expenseRepo = expenseRepo;
    expect(await reportsRepo.sumDepartmentExpenses('supply', new Date('2026-10-01'), new Date('2026-11-01'))).toBe(12000);
    expect(await reportsRepo.sumDepartmentExpenses('supply', new Date('2026-10-01'), new Date('2026-11-01'), 'stock_writeoff')).toBe(2000);
    const consolidated = new ReportsService({
      sumExternalSales: async () => 100000,
      sumInternalTransferRevenue: async () => 0,
      sumConsolidatedCogs: async () => 0,
      sumLedgerAccount: async (_department: unknown, codes: string[]) => codes.includes('operating_expense') ? journal.filter(e => e.accountId === 'operating_expense').reduce((s, e) => s + Number(e.amount), 0) : 0,
    } as any);
    expect((await consolidated.getConsolidatedProfitLoss('2026-10-01', '2026-10-31')).netProfit).toBe('90000.00');
    await service.recordAccountTransaction('investor', { action: InvestorAccountAction.WITHDRAWAL, amount: '10000.00', departmentId: 'supply', transactionDate: '2026-11-01', paymentMethod: 'cash', cashAccountId: 'cash' }, 'admin');
    expect(balance()).toBe(0);
    expect(journal.filter(e => e.accountId === 'cash')).toEqual([expect.objectContaining({ entryType: 'credit', amount: '10000.00' })]);
    expect((await consolidated.getConsolidatedProfitLoss('2026-10-01', '2026-10-31')).netProfit).toBe('90000.00');
    // A transaction saved by the old running backend must be recognized once,
    // without changing its journal or adding another investor credit.
    journal.find(e => e.accountId === 'operating_expense').accountId = 'retained_earnings';
    const snapshot = JSON.stringify(journal);
    expect(await sumManualInvestorProfitExpense(manager, 'supply', '2026-10-01', '2026-10-31')).toBe(10000);
    expect(await sumManualInvestorProfitExpense(manager, null, '2026-10-01', '2026-11-01', true, true)).toBe(10000);
    expect(await new ExpensesRepository(expenseRepo, {} as any).sumTotal('supply', '2026-10-01', '2026-10-31')).toBe('12000.00');
    expect(JSON.stringify(journal)).toBe(snapshot);
  });
});
