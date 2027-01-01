import { Injectable, Optional } from '@nestjs/common';
import { ReportsService } from '../reports/reports.service';
import { centsToMoney, moneyToCents } from '../../common/utils/money.util';
import { EntityManager } from 'typeorm';
import { LedgerRepository } from './ledger.repository';
import { LedgerEntry } from './entities/ledger-entry.entity';
import { BadRequestException } from '@nestjs/common';

export interface PostEntryDto {
  departmentId: string;
  accountCode: string;
  partyId?: string;
  entryType: 'debit' | 'credit';
  amount: string;
  entryDate: Date;
  sourceType: string;
  sourceId: string;
  description?: string;
  createdBy?: string;
  cashAccountId?: string;
  bankAccountId?: string;
  bankTransactionMethod?: 'cheque' | 'app';
  chequeNumber?: string;
  appReference?: string;
}

@Injectable()
export class LedgerService {
  constructor(
    private readonly ledgerRepo: LedgerRepository,
    @Optional() private readonly reports?: ReportsService,
  ) {}

  getAdminCashAccountId(manager?: EntityManager) {
    return this.ledgerRepo.adminCashAccountId(manager);
  }

  async post(
    entries: PostEntryDto[],
    manager?: EntityManager,
    preserveHistoricalCash = false,
  ): Promise<void> {
    const debitCents = entries
      .filter((entry) => entry.entryType === 'debit')
      .reduce((sum, entry) => sum + this.toCents(entry.amount), 0);
    const creditCents = entries
      .filter((entry) => entry.entryType === 'credit')
      .reduce((sum, entry) => sum + this.toCents(entry.amount), 0);
    if (debitCents !== creditCents) {
      throw new Error(
        `Unbalanced ledger posting: debits ${this.fromCents(debitCents)} do not equal credits ${this.fromCents(creditCents)}`,
      );
    }

    const adminCashId =
      !preserveHistoricalCash &&
      entries.some((entry) => entry.accountCode === 'cash')
        ? await this.ledgerRepo.adminCashAccountId(manager)
        : undefined;
    if (
      adminCashId &&
      entries.some(
        (entry) =>
          entry.accountCode === 'cash' &&
          entry.cashAccountId &&
          entry.cashAccountId !== adminCashId,
      )
    ) {
      throw new BadRequestException(
        'Cash transactions must use Admin Cash Drawer',
      );
    }
    const resolved = await Promise.all(
      entries.map(async (dto) => {
        const account = await this.ledgerRepo.findAccountByCode(
          dto.accountCode,
          manager,
        );
        return {
          departmentId: dto.departmentId,
          accountId: account.id,
          partyId: dto.partyId,
          entryType: dto.entryType,
          amount: dto.amount,
          entryDate: dto.entryDate.toISOString().slice(0, 10),
          sourceType: this.sourceType(dto.sourceType),
          sourceId: dto.sourceId,
          description: dto.description,
          createdBy: dto.createdBy,
          cashAccountId:
            dto.accountCode === 'cash' && adminCashId
              ? adminCashId
              : dto.cashAccountId,
          bankAccountId: dto.bankAccountId,
          bankTransactionMethod: dto.bankTransactionMethod,
          chequeNumber: dto.chequeNumber,
          appReference: dto.appReference,
        } as Partial<LedgerEntry>;
      }),
    );

    await this.ledgerRepo.saveEntries(resolved, manager);
  }

  async getPartyStatement(partyId: string, from?: string, to?: string) {
    const start = from ? new Date(from) : new Date('1970-01-01');
    const end = to ? new Date(to) : new Date();
    const entries = await this.ledgerRepo.findByParty(partyId, start, end);

    const netProfitParty = this.reports &&
      this.ledgerRepo.findDepartmentNetProfitParty
      ? (await this.ledgerRepo.findDepartmentNetProfitParty(partyId))[0]
      : undefined;
    const dailyNetProfit =
      netProfitParty && this.reports
        ? await this.reports.getDepartmentNetProfitByDay(
            netProfitParty.departmentId,
            from,
            to,
          )
        : undefined;
    let balanceCents = 0;
    let withBalance: Array<Record<string, unknown>>;
    if (dailyNetProfit) {
      const activity = [
        ...dailyNetProfit.map((daily) => ({
          date: daily.date,
          order: 0,
          entry: {
            id: `department-net-profit-${netProfitParty!.departmentId}-${daily.date}`,
            sourceId: daily.date,
            departmentId: netProfitParty!.departmentId,
            partyId,
            entryDate: daily.date,
            entryType: moneyToCents(daily.netProfit) < 0n ? 'debit' : 'credit',
            amount: centsToMoney(
              moneyToCents(daily.netProfit) < 0n
                ? -moneyToCents(daily.netProfit)
                : moneyToCents(daily.netProfit),
            ),
            sourceType: 'calculated_net_profit',
            description: 'Daily department net profit / loss (continuously calculated)',
          },
          signedCents: Number(moneyToCents(daily.netProfit)),
        })),
        ...entries.map((entry) => ({
          date: String(entry.entryDate).slice(0, 10),
          order: 1,
          entry,
          signedCents:
            (entry.entryType === 'credit' ? 1 : -1) *
            this.toCents(entry.amount),
        })),
      ].sort((left, right) =>
        left.date === right.date
          ? left.order - right.order
          : left.date.localeCompare(right.date),
      );
      withBalance = activity.map(({ entry, signedCents }) => {
        balanceCents += signedCents;
        return {
          ...entry,
          runningBalance: this.fromCents(balanceCents),
          quantityKg: 'quantityKg' in entry ? entry.quantityKg : undefined,
          ratePerKg: 'ratePerKg' in entry ? entry.ratePerKg : undefined,
          totalAmount: 'totalAmount' in entry ? entry.totalAmount : undefined,
        };
      });
    } else {
      withBalance = entries.map((entry) => {
        const amountCents = this.toCents(entry.amount);
        const balanceSign = entry.entryType === 'credit' ? 1 : -1;
        balanceCents += balanceSign * amountCents;
        return {
          ...entry,
          runningBalance: this.fromCents(balanceCents),
          quantityKg: entry.quantityKg,
          ratePerKg: entry.ratePerKg,
          totalAmount: entry.totalAmount,
        };
      });
    }

    const accruals = (
      (await this.reports?.getPartnerAccruals(from, to, [partyId])) ?? []
    ).filter((p) => p.partyId === partyId);
    const accrued = accruals.reduce(
      (sum, p) => sum + moneyToCents(p.profitShare),
      0n,
    );
    const closing = centsToMoney(BigInt(balanceCents) + accrued);
    // A derived accrual is shown explicitly alongside immutable cash/ledger entries.
    const profitEntries = accruals.map((p) => {
      balanceCents += Number(moneyToCents(p.profitShare));
      return {
        id: `partner-accrual-${p.departmentId}-${p.userId}`,
        departmentId: p.departmentId,
        partyId,
        entryDate: to ?? new Date().toISOString().slice(0, 10),
        entryType: moneyToCents(p.profitShare) < 0n ? 'debit' : 'credit',
        amount: p.profitShare.replace('-', ''),
        sourceType: 'partner_profit_accrual',
        description: `${p.departmentName} profit / loss (${p.ownershipLabel}) — continuously calculated`,
        runningBalance: this.fromCents(balanceCents),
      };
    });
    return {
      entries: [...withBalance, ...profitEntries],
      closingBalance: closing,
    };
  }

  async getDepartmentNetProfitAccountBalance(
    departmentId: string,
    from?: string,
    to?: string,
  ): Promise<string | undefined> {
    const [account] =
      await this.ledgerRepo.findDepartmentNetProfitPartyByDepartment(
        departmentId,
      );
    if (!account) return undefined;
    return (await this.getPartyStatement(account.partyId, from, to))
      .closingBalance;
  }

  findBySource(
    sourceType: LedgerEntry['sourceType'],
    sourceId: string,
    manager?: EntityManager,
  ) {
    return this.ledgerRepo.findBySource(sourceType, sourceId, manager);
  }

  async getPartyBalances(partyIds: string[], departmentId?: string): Promise<Map<string, string>> {
    const rows = await this.ledgerRepo.getPartyBalances(partyIds, departmentId);
    const balances = new Map<string, string>(
      rows.map((r) => [r.partyId, Number(r.balance).toFixed(2)]),
    );
    if (!partyIds.length) return balances;
    const requestedParties = new Set(partyIds);
    for (const partner of (await this.reports?.getPartnerAccruals(
      undefined,
      undefined,
      partyIds,
    )) ?? []) {
      if (requestedParties.has(partner.partyId!) && (!departmentId || partner.departmentId === departmentId))
        balances.set(
          partner.partyId!,
          centsToMoney(
            moneyToCents(balances.get(partner.partyId!) ?? '0.00') +
              moneyToCents(partner.profitShare),
          ),
        );
    }
    if (this.reports && this.ledgerRepo.getDepartmentNetProfitPartyIds) {
      const netProfitParties =
        await this.ledgerRepo.getDepartmentNetProfitPartyIds(
          partyIds,
          departmentId,
        );
      const netProfitByDepartment = new Map<string, string>();
      for (const party of netProfitParties) {
        let netProfit = netProfitByDepartment.get(party.departmentId);
        if (netProfit === undefined) {
          netProfit = (
            await this.reports.getDepartmentProfitLoss(
              undefined,
              undefined,
              party.departmentId,
            )
          ).find((department) => department.departmentId === party.departmentId)
            ?.netProfit ?? '0.00';
          netProfitByDepartment.set(party.departmentId, netProfit);
        }
        balances.set(
          party.partyId,
          centsToMoney(
            moneyToCents(balances.get(party.partyId) ?? '0.00') +
              moneyToCents(netProfit),
          ),
        );
      }
    }
    return balances;
  }

  async getDepartmentPartyBalances(
    departmentId: string,
    manager?: EntityManager,
  ) {
    const parties =
      await this.ledgerRepo.getDepartmentPartyBalances(departmentId, manager);
    for (const partner of (await this.reports?.getPartnerAccruals()) ?? []) {
      if (partner.departmentId !== departmentId) continue;
      let party = parties.find((p) => p.partyId === partner.partyId);
      if (!party) {
        party = {
          partyId: partner.partyId!,
          partyName: partner.partnerName,
          partyType: partner.partyType ?? 'partner',
          balance: '0.00',
        };
        parties.push(party);
      }
      party.balance = centsToMoney(
        moneyToCents(Number(party.balance).toFixed(2)) +
          moneyToCents(partner.profitShare),
      );
    }
    if (this.reports) {
      const netProfitParty = parties.find(
        (party) => party.partyType === 'department_net_profit',
      );
      if (netProfitParty) {
        const netProfit = (
          await this.reports.getDepartmentProfitLoss(
            undefined,
            undefined,
            departmentId,
          )
        ).find((department) => department.departmentId === departmentId)
          ?.netProfit;
        if (netProfit !== undefined) {
          netProfitParty.netProfit = netProfit;
          netProfitParty.settlementAdjustment = netProfitParty.balance;
          netProfitParty.balance = centsToMoney(
            moneyToCents(netProfitParty.balance) + moneyToCents(netProfit),
          );
        }
      }
    }
    let receivableCents = 0;
    let payableCents = 0;
    for (const party of parties) {
      const cents = this.toCents(Number(party.balance).toFixed(2));
      if (cents < 0) receivableCents += Math.abs(cents);
      if (cents > 0) payableCents += cents;
    }
    return {
      departmentId,
      totalReceivable: this.fromCents(receivableCents),
      totalPayable: this.fromCents(payableCents),
      parties: parties.map((party) => ({
        ...party,
        balance: Number(party.balance).toFixed(2),
      })),
    };
  }

  async getPartyDepartmentBalance(
    partyId: string,
    departmentId: string,
    manager?: EntityManager,
  ) {
    const balances = await this.getDepartmentPartyBalances(
      departmentId,
      manager,
    );
    return balances.parties.find((party) => party.partyId === partyId)?.balance;
  }

  async reverseSource(
    sourceType: LedgerEntry['sourceType'],
    sourceId: string,
    createdBy: string,
    manager: EntityManager,
  ) {
    const entries = await this.ledgerRepo.findBySource(
      sourceType,
      sourceId,
      manager,
    );
    if (!entries.length)
      throw new Error('Original ledger entries were not found');
    await this.post(
      entries.map((entry) => ({
        departmentId: entry.departmentId,
        accountCode: entry.account.code,
        partyId: entry.partyId ?? undefined,
        entryType:
          entry.entryType === 'debit'
            ? ('credit' as const)
            : ('debit' as const),
        amount: entry.amount,
        entryDate: new Date(entry.entryDate),
        sourceType,
        sourceId,
        description: 'Cancellation reversal',
        createdBy,
        cashAccountId: entry.cashAccountId,
        bankAccountId: entry.bankAccountId,
        bankTransactionMethod: entry.bankTransactionMethod,
        chequeNumber: entry.chequeNumber,
        appReference: entry.appReference,
      })),
      manager,
      true,
    );
  }

  async sumByAccount(
    departmentId: string,
    accountCode: string,
    from: string,
    to: string,
    entryType: 'debit' | 'credit',
    excludedSourceType?: LedgerEntry['sourceType'],
  ): Promise<string> {
    const entries = await this.ledgerRepo.findByDepartmentAndDateRange(
      departmentId,
      from,
      to,
      accountCode,
    );
    const sumCents = entries
      .filter((e) => e.sourceType !== excludedSourceType)
      .reduce(
        (acc, e) =>
          acc +
          (e.entryType === entryType
            ? this.toCents(e.amount)
            : -this.toCents(e.amount)),
        0,
      );
    const pending =
      accountCode === 'payroll_expense' && entryType === 'debit'
        ? await this.ledgerRepo.pendingPayrollBonuses(
            departmentId,
            new Date(from),
            new Date(to),
          )
        : 0;
    const legacyProfit = accountCode === 'operating_expense' && excludedSourceType !== 'investor_capital'
      ? await this.ledgerRepo.legacyManualInvestorProfit(departmentId, from, to) : 0;
    return this.fromCents(sumCents + Math.round(pending * 100) +
      Math.round(legacyProfit * 100) * (entryType === 'debit' ? 1 : -1));
  }

  private toCents(value: string): number {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
    if (!match) throw new Error(`Invalid monetary value: ${value}`);
    const cents =
      Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'));
    return match[1] === '-' ? -cents : cents;
  }

  private fromCents(cents: number): string {
    const sign = cents < 0 ? '-' : '';
    const absolute = Math.abs(cents);
    return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
  }

  private sourceType(value: string): LedgerEntry['sourceType'] {
    const values: LedgerEntry['sourceType'][] = [
      'purchase',
      'sale',
      'internal_transfer',
      'payment',
      'expense',
      'salary',
      'salary_withdrawal',
      'advance',
      'bonus',
      'stock_writeoff',
      'opening_balance',
      'committee',
      'investment',
      'brother_adjustment',
      'investor_capital',
      'investor_profit',
      'zakat_fund',
      'cash_adjustment',
      'party_adjustment',
    ];
    const matched = values.find((candidate) => candidate === value);
    if (!matched) throw new Error(`Invalid ledger source type: ${value}`);
    return matched;
  }
}
