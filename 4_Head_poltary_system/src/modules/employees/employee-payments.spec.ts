import { DataSource } from 'typeorm';
import { EmployeesService } from './employees.service';
import { EmployeesRepository } from './employees.repository';
import { LedgerService } from '../ledger/ledger.service';
import { Employee } from './entities/employee.entity';
import { Party } from '../parties/entities/party.entity';

describe('Employee payment account', () => {
  let employee: any;
  const manager = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    query: jest.fn().mockResolvedValue([]),
  };
  const ledger = { post: jest.fn() };
  const dataSource = { transaction: jest.fn(async (fn) => fn(manager)) };
  const service = new EmployeesService(
    {} as EmployeesRepository,
    dataSource as unknown as DataSource,
    ledger as unknown as LedgerService,
  );
  beforeEach(() => {
    jest.clearAllMocks();
    employee = {
      id: 'employee-1',
      fullName: 'Worker',
      phone: '123',
      departmentId: 'dept-1',
      isActive: true,
    };
    manager.findOne.mockImplementation(async (type) =>
      type === Employee ? employee : { id: 'party-1' },
    );
    manager.find.mockResolvedValue([]);
    manager.create.mockImplementation((_type, data) => data);
    manager.save.mockResolvedValue({ id: 'party-1' });
  });
  it('creates a zero-balance employee party and links it without touching payroll or ledger', async () => {
    expect((await service.enablePaymentAccount(employee.id)).data.partyId).toBe(
      'party-1',
    );
    expect(manager.findOne).toHaveBeenCalledWith(Employee, {
      where: { id: employee.id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(manager.create).toHaveBeenCalledWith(
      Party,
      expect.objectContaining({
        partyType: 'employee',
        openingBalance: '0.00',
        primaryDepartmentId: 'dept-1',
        departments: [{ id: 'dept-1' }],
      }),
    );
    expect(manager.update).toHaveBeenCalledWith(Employee, employee.id, {
      partyId: 'party-1',
    });
    expect(ledger.post).not.toHaveBeenCalled();
    expect(manager.save).toHaveBeenCalledTimes(1);
  });
  it('returns an existing link without creating another account', async () => {
    employee.partyId = 'party-1';
    await service.enablePaymentAccount(employee.id);
    expect(manager.save).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });
  it('reuses the same registered user account despite its older shop-owner label', async () => {
    employee.userId = 'registered-user';
    const original = {
      id: 'original',
      userId: employee.userId,
      partyType: 'shop_owner',
      openingBalance: '-26800.00',
      departments: [{ id: 'dept-1' }],
    };
    manager.find.mockResolvedValue([original]);
    expect((await service.enablePaymentAccount(employee.id)).data.partyId).toBe(
      'original',
    );
    expect(manager.create).not.toHaveBeenCalled();
    expect(original.openingBalance).toBe('-26800.00');
    expect(original.partyType).toBe('employee');
    expect(manager.update).toHaveBeenCalledWith(Employee, employee.id, {
      partyId: 'original',
    });
    expect(ledger.post).not.toHaveBeenCalled();
  });
  it('stores the registered user identity when an account genuinely needs creating', async () => {
    employee.userId = 'registered-user';
    await service.enablePaymentAccount(employee.id);
    expect(manager.create).toHaveBeenCalledWith(
      Party,
      expect.objectContaining({ userId: 'registered-user' }),
    );
  });
  it('rejects ambiguous pre-existing accounts instead of creating a third account', async () => {
    employee.userId = 'registered-user';
    manager.find.mockResolvedValue([{ id: 'one' }, { id: 'two' }]);
    await expect(service.enablePaymentAccount(employee.id)).rejects.toThrow(
      'Multiple accounts',
    );
    expect(manager.create).not.toHaveBeenCalled();
    expect(manager.update).not.toHaveBeenCalled();
  });
  it('does not match accounts by name alone when user identities differ', async () => {
    employee.userId = 'second-user';
    manager.find.mockResolvedValue([]);
    await service.enablePaymentAccount(employee.id);
    expect(manager.find).toHaveBeenCalledWith(
      Party,
      expect.objectContaining({ where: { userId: 'second-user' } }),
    );
    expect(manager.create).toHaveBeenCalled();
  });
  it.each(['missing', 'inactive', 'department', 'deleted-party'])(
    'rejects %s before creating an account',
    async (scenario) => {
      if (scenario === 'missing') employee = null;
      if (scenario === 'inactive') employee.isActive = false;
      if (scenario === 'department') employee.departmentId = null;
      if (scenario === 'deleted-party') {
        employee.partyId = 'party-1';
        manager.findOne.mockImplementation(async (type) =>
          type === Employee ? employee : null,
        );
      }
      await expect(
        service.enablePaymentAccount('employee-1'),
      ).rejects.toThrow();
      expect(manager.save).not.toHaveBeenCalled();
      expect(ledger.post).not.toHaveBeenCalled();
    },
  );
});

describe('Unified employee account', () => {
  it('credits salary once to the employee statement, without a duplicate offset posting', async () => {
    const employee = {
      id: 'e',
      partyId: 'p',
      fullName: 'Worker',
      isActive: true,
      baseSalary: '13000.00',
      departmentId: 'd',
    };
    const manager = {
      findOne: jest.fn().mockResolvedValue(employee),
      create: jest.fn((_entity, value) => value),
      save: jest.fn(async (_entity, value) => ({ id: 'r', ...value })),
    };
    const repository = {
      findSalaryRun: jest.fn().mockResolvedValue(null),
      findBonusesForPeriod: jest.fn().mockResolvedValue([]),
    };
    const post = jest.fn();
    const service = new EmployeesService(
      repository as unknown as EmployeesRepository,
      { transaction: async (fn: any) => fn(manager) } as unknown as DataSource,
      { post } as unknown as LedgerService,
    );
    const run = await service.runPayroll(
      { employeeId: 'e', periodMonth: 11, periodYear: 2026 },
      'owner',
    );
    expect(run).toMatchObject({
      netPayable: '13000.00',
      amountPaid: '0.00',
      partyOffsetAmount: '0.00',
    });
    expect(post.mock.calls[0][0].filter((entry: any) => entry.partyId)).toEqual(
      [
        expect.objectContaining({
          partyId: 'p',
          accountCode: 'employee_salary_payable',
          entryType: 'credit',
          amount: '13000.00',
        }),
      ],
    );
  });

  it.each([
    {
      balance: '15000.00',
      salary: '65000.00',
      paid: '0.00',
      expected: 1500000n,
    },
    { balance: '-35000.00', salary: '65000.00', paid: '0.00', expected: 0n },
    {
      balance: '65000.00',
      salary: '65000.00',
      paid: '0.00',
      expected: 6500000n,
    },
    {
      balance: '15000.00',
      salary: '65000.00',
      paid: '5000.00',
      expected: 1500000n,
    },
    {
      balance: '75000.00',
      salary: '65000.00',
      paid: '0.00',
      expected: 6500000n,
    },
    { balance: '0.00', salary: '0.00', paid: '0.00', expected: 0n },
    { balance: '0.01', salary: '0.03', paid: '0.00', expected: 1n },
  ])(
    'caps salary by the account balance (case %#)',
    async ({ balance, salary, paid, expected }) => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([{ amount: balance }])
        .mockResolvedValueOnce([{ source_id: 'r', amount: salary }]);
      const service = new EmployeesService(
        {} as EmployeesRepository,
        { query } as unknown as DataSource,
        {} as LedgerService,
      );
      const runs = [{ id: 'r', netPayable: salary, amountPaid: paid }];
      expect(
        await (service as any).availableEmployeeSalary(
          { partyId: 'p' },
          runs,
          runs,
        ),
      ).toBe(expected);
    },
  );

  it('includes an unposted late bonus once, and does not double count an accrued bonus', async () => {
    const query = jest.fn();
    const service = new EmployeesService(
      {} as EmployeesRepository,
      { query } as unknown as DataSource,
      {} as LedgerService,
    );
    const saved = [{ id: 'r', netPayable: '1000.00', amountPaid: '0.00' }];
    const projected = [{ ...saved[0], netPayable: '1200.00' }];
    query
      .mockResolvedValueOnce([{ amount: '1000.00' }])
      .mockResolvedValueOnce([{ source_id: 'r', amount: '1000.00' }]);
    expect(
      await (service as any).availableEmployeeSalary(
        { partyId: 'p' },
        saved,
        projected,
      ),
    ).toBe(120000n);
    query
      .mockResolvedValueOnce([{ amount: '1200.00' }])
      .mockResolvedValueOnce([{ source_id: 'r', amount: '1200.00' }]);
    expect(
      await (service as any).availableEmployeeSalary(
        { partyId: 'p' },
        saved,
        projected,
      ),
    ).toBe(120000n);
  });
});
