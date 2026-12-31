import { DataSource } from 'typeorm';
import { EmployeesService } from './employees.service';
import { EmployeesRepository } from './employees.repository';
import { LedgerService } from '../ledger/ledger.service';
import { Employee } from './entities/employee.entity';
import { SalaryRun } from './entities/salary-run.entity';

describe('monthly payroll corrections', () => {
  let run: any;
  const employee = {
    id: 'e',
    partyId: 'p',
    departmentId: 'd',
    baseSalary: '65000.00',
  };
  const manager = {
    findOne: jest.fn(),
    find: jest.fn(),
    query: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
  };
  const repository = { findBonusesForPeriod: jest.fn() };
  const ledger = { post: jest.fn() };
  const service = new EmployeesService(
    repository as unknown as EmployeesRepository,
    { transaction: async (fn: any) => fn(manager) } as unknown as DataSource,
    ledger as unknown as LedgerService,
  );
  beforeEach(() => {
    jest.clearAllMocks();
    run = {
      id: 'r',
      employeeId: 'e',
      periodMonth: 9,
      periodYear: 2026,
      baseSalary: '35000.00',
      totalBonuses: '0.00',
      manualDeduction: '0.00',
      totalAdvancesDeducted: '0.00',
      partyOffsetAmount: '0.00',
      netPayable: '35000.00',
      amountPaid: '32070.00',
    };
    manager.findOne.mockImplementation(async (type) =>
      type === Employee ? employee : run,
    );
    manager.query.mockResolvedValue([{ amount: '35000.00' }]);
    manager.find.mockResolvedValue([]);
    repository.findBonusesForPeriod.mockResolvedValue([]);
    manager.save.mockImplementation(async (_type, value) => value);
  });
  it('increases salary with balanced employee/account and expense entries without moving cash', async () => {
    const result = await service.updatePayroll(
      'e',
      'r',
      { baseSalary: 37000 },
      'owner',
    );
    expect(result.data.netPayable).toBe('37000.00');
    expect(employee.baseSalary).toBe('65000.00');
    expect(ledger.post.mock.calls[0][0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: 'payroll_expense',
          entryType: 'debit',
          amount: '2000.00',
        }),
        expect.objectContaining({
          accountCode: 'employee_salary_payable',
          entryType: 'credit',
          partyId: 'p',
          amount: '2000.00',
        }),
      ]),
    );
    expect(
      ledger.post.mock.calls[0][0].some((e) =>
        ['cash', 'bank'].includes(e.accountCode),
      ),
    ).toBe(false);
  });
  it('reduces a fully paid salary only to its withdrawn amount and reverses just the difference', async () => {
    await service.updatePayroll('e', 'r', { baseSalary: 32070 }, 'owner');
    expect(run.paymentStatus).toBe('paid');
    expect(ledger.post.mock.calls[0][0][0]).toMatchObject({
      entryType: 'credit',
      amount: '2930.00',
    });
  });
  it.each([
    { baseSalary: 30000 },
    { baseSalary: -1 },
    { manualDeduction: 50000 },
    { baseSalary: 35000.001 },
  ])('rejects unsafe edits before posting: %j', async (body) => {
    await expect(
      service.updatePayroll('e', 'r', body, 'owner'),
    ).rejects.toThrow();
    expect(ledger.post).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });
  it('preserves recovered advances and historical offsets', async () => {
    run.totalAdvancesDeducted = '1000.00';
    run.partyOffsetAmount = '2000.00';
    run.amountPaid = '32000.00';
    await expect(
      service.updatePayroll('e', 'r', { baseSalary: 34999 }, 'owner'),
    ).rejects.toThrow();
    expect(ledger.post).not.toHaveBeenCalled();
  });
  it('includes late bonuses once using the actual accrued ledger balance', async () => {
    repository.findBonusesForPeriod.mockResolvedValue([{ amount: '2000.00' }]);
    manager.query.mockResolvedValue([{ amount: '37000.00' }]);
    await service.updatePayroll('e', 'r', { baseSalary: 35000 }, 'owner');
    expect(run.totalBonuses).toBe('2000.00');
    expect(ledger.post).not.toHaveBeenCalled();
  });
  it('rejects cancelled or foreign employee payroll', async () => {
    manager.findOne.mockImplementation(async (type) =>
      type === Employee ? employee : null,
    );
    await expect(
      service.updatePayroll('e', 'wrong', {}, 'owner'),
    ).rejects.toThrow('Payroll not found');
    expect(ledger.post).not.toHaveBeenCalled();
  });
  it('moves the payroll period and accrual dates without posting money again', async () => {
    manager.query
      .mockResolvedValueOnce([{ amount: '35000.00' }])
      .mockResolvedValueOnce([
        {
          accountCode: 'payroll_expense',
          departmentId: 'd',
          partyId: null,
          entryDate: '2026-09-01',
          amount: '35000.00',
        },
        {
          accountCode: 'employee_salary_payable',
          departmentId: 'd',
          partyId: 'p',
          entryDate: '2026-09-01',
          amount: '-35000.00',
        },
      ]);
    await service.updatePayroll(
      'e',
      'r',
      { periodMonth: 10, periodYear: 2026 },
      'owner',
    );
    expect(run.periodMonth).toBe(10);
    expect(run.amountPaid).toBe('32070.00');
    const entries = ledger.post.mock.calls[0][0];
    expect(entries).toHaveLength(4);
    expect(entries.filter((e) => e.entryDate.getUTCMonth() === 9)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: 'payroll_expense',
          entryType: 'debit',
          amount: '35000.00',
        }),
        expect.objectContaining({
          accountCode: 'employee_salary_payable',
          entryType: 'credit',
          amount: '35000.00',
        }),
      ]),
    );
    expect(
      manager.query.mock.calls.every(
        ([sql]) => !sql.includes('UPDATE ledger_entries'),
      ),
    ).toBe(true);
    expect(manager.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ notes: 'Payroll 10/2026' }),
    );
    expect(ledger.post).toHaveBeenCalledTimes(1);
  });
  it('rejects another active payroll in the selected month', async () => {
    manager.findOne.mockImplementation(async (type, options) =>
      type === Employee
        ? employee
        : options.where.periodMonth
          ? { id: 'other' }
          : run,
    );
    await expect(
      service.updatePayroll('e', 'r', { periodMonth: 10 }, 'owner'),
    ).rejects.toThrow('already exists');
    expect(manager.save).not.toHaveBeenCalled();
  });
  it('requires bonus reconciliation before moving a payroll month', async () => {
    manager.find.mockResolvedValue([
      { bonusDate: '2026-09-15', amount: '1000' },
    ]);
    await expect(
      service.updatePayroll('e', 'r', { periodMonth: 10 }, 'owner'),
    ).rejects.toThrow('Reconcile bonuses');
    expect(manager.save).not.toHaveBeenCalled();
  });
  it.each([
    { periodMonth: 0 },
    { periodMonth: 13 },
    { periodYear: 1999 },
    { periodMonth: 1.5 },
  ])('rejects invalid period %j', async (body) => {
    await expect(
      service.updatePayroll('e', 'r', body, 'owner'),
    ).rejects.toThrow('valid payroll');
    expect(manager.save).not.toHaveBeenCalled();
  });
});
