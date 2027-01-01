import { StockMovement } from '../inventory/entities/stock-movement.entity';
import { LedgerEntry } from '../ledger/entities/ledger-entry.entity';
import {
  Injectable,
  OnModuleInit,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { BrokerageRepository } from './brokerage.repository';
import {
  CreateBrokeragePurchaseDto,
  CreateBrokerageSaleDto,
  ListBrokeragePurchasesQueryDto,
  ListBrokerageSalesQueryDto,
} from './dto/brokerage.dto';
import { DepartmentsService } from '../departments/departments.service';
import { InventoryService } from '../inventory/inventory.service';
import { LedgerService, PostEntryDto } from '../ledger/ledger.service';
import { ExpensesService } from '../expenses/expenses.service';
import { StockMovementSourceEnum } from '../inventory/enums/stock-movement.enum';
import { BrokeragePurchase } from './entities/brokerage-purchase.entity';
import { BrokeragePurchaseStatus } from './entities/brokerage-purchase.entity';
import {
  BrokerageSale,
  BrokerageSaleDestination,
  BrokerageSaleStatus,
} from './entities/brokerage-sale.entity';
import { InvoicesService } from '../invoices/invoices.service';
import { NotificationsService } from '../notifications/notifications.service';
import { publishBusinessDocument } from '../invoices/business-document.helper';
import { resolveTransactionPayment } from '../ledger/transaction-payment.helper';
import { SupplyPurchase } from '../supply/entities/supply-purchase.entity';
import { Party } from '../parties/entities/party.entity';
import { PartyTypeEnum } from '../../common/types/party-type.enum';
import { paymentAccountLink } from '../accounts/dto/payment-account-selection.dto';
import { Vehicle } from '../vehicles/entities/vehicle.entity';
import {
  InvestmentAssignment,
  InvestmentAssignmentStatus,
} from '../investments/entities/investment-assignment.entity';

@Injectable()
export class BrokerageService implements OnModuleInit {
  private readonly logger = new Logger(BrokerageService.name);
  private brokerageDepartmentId: string;
  private supplyDepartmentId: string;

  constructor(
    private readonly brokerageRepository: BrokerageRepository,
    private readonly departmentsService: DepartmentsService,
    private readonly inventoryService: InventoryService,
    private readonly ledgerService: LedgerService,
    private readonly dataSource: DataSource,
    private readonly expensesService?: ExpensesService,
    @Optional() private readonly invoicesService?: InvoicesService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  async onModuleInit() {
    try {
      const [brokerage, supply] = await Promise.all([
        this.departmentsService.findByType('BROKERAGE'),
        this.departmentsService.findByType('SUPPLY'),
      ]);
      this.brokerageDepartmentId = brokerage.id;
      this.supplyDepartmentId = supply.id;
    } catch {
      this.logger.warn(
        'Brokerage department not found — run `npm run seed` to initialise departments.',
      );
    }
  }

  private async requireInternalParty(
    manager: EntityManager,
    representedDepartmentId: string,
  ): Promise<Party> {
    const existing = await manager.findOne(Party, {
      where: { linkedDepartmentId: representedDepartmentId },
    });
    if (existing) return existing;

    // Auto-create the missing internal party so the transfer can proceed
    // without requiring a manual seed run.
    const department = await manager.findOne(
      (await import('../departments/entities/department.entity')).Department,
      { where: { id: representedDepartmentId } },
    );
    const name = department
      ? `${department.name} Internal Department`
      : `Internal Department ${representedDepartmentId}`;
    return manager.save(
      manager.create(Party, {
        partyType: PartyTypeEnum.INTERNAL_DEPARTMENT,
        name,
        linkedDepartmentId: representedDepartmentId,
        primaryDepartmentId: representedDepartmentId,
        openingBalance: '0',
        notes: `Auto-created internal party for department ${representedDepartmentId}`,
      } as Partial<Party>),
    );
  }

  private ensureBrokerageDepartment() {
    if (!this.brokerageDepartmentId) {
      throw new Error(
        'Brokerage department not initialised. Run `npm run seed` first.',
      );
    }
  }

  private async validateVehicle(
    vehicleId: string | undefined,
    manager: EntityManager,
  ): Promise<void> {
    if (!vehicleId) return;
    const vehicle = await manager.findOne(Vehicle, {
      where: { id: vehicleId, isActive: true },
    });
    if (!vehicle || vehicle.departmentId !== this.brokerageDepartmentId)
      throw new BadRequestException(
        'Select an active vehicle assigned to Brokerage',
      );
  }

  async createPurchase(dto: CreateBrokeragePurchaseDto, createdBy: string) {
    this.ensureBrokerageDepartment();
    const saved = await this.dataSource.transaction(async (manager) => {
      await this.validateVehicle(dto.vehicleId, manager);
      const totalAmount = (dto.quantityKg * dto.ratePerKg).toFixed(2);
      const payment = resolveTransactionPayment({
        totalAmount,
        enteredAmount: dto.paymentMethod === 'credit' ? 0 : dto.amountPaid,
        paymentMethod: dto.paymentMethod,
        ...paymentAccountLink(dto),
        partyId: dto.partyId,
        amountLabel: 'Amount paid',
      });
      const purchase = manager.create(BrokeragePurchase, {
        departmentId: this.brokerageDepartmentId,
        partyId: dto.partyId,
        vehicleId: dto.vehicleId,
        quantityKg: dto.quantityKg.toFixed(3),
        ratePerKg: dto.ratePerKg.toFixed(2),
        totalAmount,
        amountPaid: payment.settledAmount,
        outstandingAmount: payment.outstandingAmount,
        paymentMethod: dto.paymentMethod,
        ...paymentAccountLink(dto),
        purchaseDate: new Date(dto.purchaseDate),
        description: dto.description,
        createdBy,
        updatedBy: createdBy,
      } as Partial<BrokeragePurchase>);

      const savedPurchase = await manager.save(BrokeragePurchase, purchase);

      await this.inventoryService.applyPurchaseIn(
        this.brokerageDepartmentId,
        dto.quantityKg,
        dto.ratePerKg,
        StockMovementSourceEnum.PURCHASE,
        savedPurchase.id,
        new Date(dto.purchaseDate),
        manager,
      );

      const entries: PostEntryDto[] = [
        {
          departmentId: this.brokerageDepartmentId,
          accountCode: 'cogs',
          entryType: 'debit',
          amount: totalAmount,
          entryDate: new Date(dto.purchaseDate),
          sourceType: StockMovementSourceEnum.PURCHASE,
          sourceId: savedPurchase.id,
          description: `Brokerage purchase ${savedPurchase.id}`,
          createdBy,
        },
      ];
      if (payment.settledValue > 0)
        entries.push({
          departmentId: this.brokerageDepartmentId,
          accountCode: dto.paymentMethod === 'bank' ? 'bank' : 'cash',
          ...paymentAccountLink(dto),
          entryType: 'credit',
          amount: payment.settledAmount,
          entryDate: new Date(dto.purchaseDate),
          sourceType: StockMovementSourceEnum.PURCHASE,
          sourceId: savedPurchase.id,
          description: `Brokerage purchase payment ${savedPurchase.id}`,
          createdBy,
        });
      if (payment.outstandingValue > 0)
        entries.push({
          departmentId: this.brokerageDepartmentId,
          accountCode: 'accounts_payable',
          partyId: dto.partyId,
          entryType: 'credit',
          amount: payment.outstandingAmount,
          entryDate: new Date(dto.purchaseDate),
          sourceType: StockMovementSourceEnum.PURCHASE,
          sourceId: savedPurchase.id,
          description: `Brokerage purchase payable ${savedPurchase.id}`,
          createdBy,
        });
      await this.ledgerService.post(entries, manager);

      return savedPurchase;
    });
    if (this.invoicesService && this.notificationsService)
      await publishBusinessDocument(
        this.invoicesService,
        this.notificationsService,
        {
          invoiceType: StockMovementSourceEnum.PURCHASE,
          departmentId: saved.departmentId,
          sourceType: StockMovementSourceEnum.PURCHASE,
          sourceId: saved.id,
          partyId: saved.partyId,
          lineItems: [
            {
              description: 'Chicken Purchase',
              qty: Number(saved.quantityKg),
              unit: 'kg',
              rate: Number(saved.ratePerKg),
              amount: Number(saved.totalAmount),
            },
          ],
          subtotal: Number(saved.totalAmount),
          totalAmount: Number(saved.totalAmount),
          notes: saved.description,
          issuedAt: new Date(saved.purchaseDate).toISOString(),
        },
        createdBy,
        {
          type: StockMovementSourceEnum.PURCHASE,
          title: 'Brokerage Purchase Recorded',
          message: `Purchase of ${saved.quantityKg}kg recorded`,
          context: {
            amount: saved.totalAmount,
            date: String(saved.purchaseDate),
            status: saved.status,
          },
        },
        this.logger,
      );
    return saved;
  }

  async findAllPurchases(
    query: ListBrokeragePurchasesQueryDto = new ListBrokeragePurchasesQueryDto(),
  ) {
    return this.brokerageRepository.findAllPurchasesPaginated(query);
  }

  async findPurchaseById(id: string) {
    const purchase = await this.brokerageRepository.findPurchaseById(id);
    if (!purchase) {
      throw new NotFoundException('Brokerage purchase not found');
    }
    return purchase;
  }

  async updatePurchase(
    id: string,
    dto: Partial<CreateBrokeragePurchaseDto>,
    actorId?: string,
  ) {
    return this.editTransaction('purchase', id, dto, actorId);
  }

  async deletePurchase(id: string, actorId: string) {
    return this.dataSource.transaction(async (manager) => {
      const purchase = await manager.findOne(BrokeragePurchase, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!purchase)
        throw new NotFoundException('Brokerage purchase not found');
      if (purchase.status === 'cancelled')
        throw new BadRequestException(
          'Brokerage purchase is already cancelled',
        );
      const investment = await manager.findOne(InvestmentAssignment, {
        where: [
          { purchaseId: id, status: InvestmentAssignmentStatus.ACTIVE },
          { purchaseId: id, status: InvestmentAssignmentStatus.SETTLED },
        ],
      });
      if (investment)
        throw new BadRequestException(
          'Cancel the linked investment assignment before cancelling this purchase',
        );
      await this.inventoryService.reverseSourceMovement(
        this.brokerageDepartmentId,
        StockMovementSourceEnum.PURCHASE,
        id,
        manager,
      );
      await this.ledgerService.reverseSource('purchase', id, actorId, manager);
      await manager.update(BrokeragePurchase, id, {
        status: BrokeragePurchaseStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledBy: actorId,
        updatedBy: actorId,
      });
    });
  }

  async createSale(dto: CreateBrokerageSaleDto, createdBy: string) {
    if (
      dto.destinationType &&
      dto.destinationType !== BrokerageSaleDestination.EXTERNAL
    )
      throw new BadRequestException(
        'Internal transfers are no longer supported',
      );
    this.ensureBrokerageDepartment();
    const saved = await this.dataSource.transaction(async (manager) => {
      await this.validateVehicle(dto.vehicleId, manager);
      const totalAmount = (dto.quantityKg * dto.ratePerKg).toFixed(2);
      const payment = resolveTransactionPayment({
        totalAmount,
        enteredAmount: dto.amountReceived,
        paymentMethod: dto.paymentMethod,
        ...paymentAccountLink(dto),
        partyId: dto.partyId,
        amountLabel: 'Amount received',
      });

      // Save the sale first so we have its ID for the stock movement
      const sale = manager.create(BrokerageSale, {
        departmentId: this.brokerageDepartmentId,
        partyId: dto.partyId,
        vehicleId: dto.vehicleId,
        quantityKg: dto.quantityKg.toFixed(3),
        ratePerKg: dto.ratePerKg.toFixed(2),
        totalAmount,
        amountReceived: payment.settledAmount,
        outstandingAmount: payment.outstandingAmount,
        commissionPerKg: '0',
        commissionAmount: '0',
        paymentMethod: dto.paymentMethod,
        ...paymentAccountLink(dto),
        destinationType:
          dto.destinationType ?? BrokerageSaleDestination.EXTERNAL,
        saleDate: new Date(dto.saleDate),
        description: dto.description,
        createdBy,
        updatedBy: createdBy,
      } as Partial<BrokerageSale>);

      const savedSale = await manager.save(BrokerageSale, sale);

      const { currentWac } = await this.inventoryService.applySaleOut(
        this.brokerageDepartmentId,
        dto.quantityKg,
        StockMovementSourceEnum.SALE,
        savedSale.id,
        new Date(dto.saleDate),
        manager,
      );

      const commission_per_kg = (dto.ratePerKg - currentWac).toFixed(2);
      const commissionAmount = (
        parseFloat(commission_per_kg) * dto.quantityKg
      ).toFixed(2);

      savedSale.commissionPerKg = commission_per_kg;
      savedSale.commissionAmount = commissionAmount;
      await manager.save(BrokerageSale, savedSale);

      const entries: PostEntryDto[] = [
        {
          departmentId: this.brokerageDepartmentId,
          accountCode: 'revenue',
          entryType: 'credit',
          amount: totalAmount,
          entryDate: new Date(dto.saleDate),
          sourceType: StockMovementSourceEnum.SALE,
          sourceId: savedSale.id,
          description: `Brokerage sale revenue ${savedSale.id}`,
          createdBy,
        },
      ];
      if (payment.settledValue > 0)
        entries.push({
          departmentId: this.brokerageDepartmentId,
          accountCode: dto.paymentMethod === 'bank' ? 'bank' : 'cash',
          ...paymentAccountLink(dto),
          entryType: 'debit',
          amount: payment.settledAmount,
          entryDate: new Date(dto.saleDate),
          sourceType: StockMovementSourceEnum.SALE,
          sourceId: savedSale.id,
          description: `Brokerage sale receipt ${savedSale.id}`,
          createdBy,
        });
      if (payment.outstandingValue > 0)
        entries.push({
          departmentId: this.brokerageDepartmentId,
          accountCode: 'accounts_receivable',
          partyId: savedSale.partyId,
          entryType: 'debit',
          amount: payment.outstandingAmount,
          entryDate: new Date(dto.saleDate),
          sourceType: StockMovementSourceEnum.SALE,
          sourceId: savedSale.id,
          description: `Brokerage sale receivable ${savedSale.id}`,
          createdBy,
        });
      await this.ledgerService.post(entries, manager);

      return savedSale;
    });
    if (this.invoicesService && this.notificationsService)
      await publishBusinessDocument(
        this.invoicesService,
        this.notificationsService,
        {
          invoiceType: StockMovementSourceEnum.SALE,
          departmentId: saved.departmentId,
          sourceType: StockMovementSourceEnum.SALE,
          sourceId: saved.id,
          partyId: saved.partyId,
          lineItems: [
            {
              description: 'Chicken Sale',
              qty: Number(saved.quantityKg),
              unit: 'kg',
              rate: Number(saved.ratePerKg),
              amount: Number(saved.totalAmount),
            },
          ],
          subtotal: Number(saved.totalAmount),
          totalAmount: Number(saved.totalAmount),
          notes: saved.description,
          issuedAt: new Date(saved.saleDate).toISOString(),
        },
        createdBy,
        {
          type: StockMovementSourceEnum.SALE,
          title: 'Brokerage Sale Recorded',
          message: `Sale of ${saved.quantityKg}kg recorded`,
          context: {
            amount: saved.totalAmount,
            date: String(saved.saleDate),
            status: saved.status,
          },
        },
        this.logger,
      );
    return saved;
  }

  async findAllSales(
    query: ListBrokerageSalesQueryDto = new ListBrokerageSalesQueryDto(),
  ) {
    return this.brokerageRepository.findAllSalesPaginated(query);
  }

  async findSaleById(id: string) {
    const sale = await this.brokerageRepository.findSaleById(id);
    if (!sale) {
      throw new NotFoundException('Brokerage sale not found');
    }
    return sale;
  }

  async updateSale(
    id: string,
    dto: Partial<CreateBrokerageSaleDto>,
    actorId?: string,
  ) {
    return this.editTransaction('sale', id, dto, actorId);
  }

  private async editTransaction(
    kind: 'purchase' | 'sale',
    id: string,
    dto: Partial<CreateBrokeragePurchaseDto & CreateBrokerageSaleDto>,
    actorId?: string,
  ) {
    this.ensureBrokerageDepartment();
    return this.dataSource.transaction(async (manager) => {
      const entity = kind === 'purchase' ? BrokeragePurchase : BrokerageSale;
      const record = await manager.findOne<BrokeragePurchase | BrokerageSale>(
        entity,
        { where: { id }, lock: { mode: 'pessimistic_write' } },
      );
      if (!record)
        throw new NotFoundException('Brokerage transaction not found');
      if (record.status === 'cancelled')
        throw new ConflictException('Cancelled transactions cannot be edited');
      if (record.departmentId !== this.brokerageDepartmentId)
        throw new BadRequestException(
          'Transaction belongs to another department',
        );
      const current = record as unknown as Omit<BrokeragePurchase, 'status'> &
        Omit<BrokerageSale, 'status'>;
      if (
        kind === 'sale' &&
        current.destinationType === BrokerageSaleDestination.SUPPLY
      )
        throw new ConflictException(
          'Cancel the source internal transfer instead of editing it',
        );
      const quantity = dto.quantityKg ?? Number(current.quantityKg);
      const rate = dto.ratePerKg ?? Number(current.ratePerKg);
      if (
        !Number.isFinite(quantity) ||
        !Number.isFinite(rate) ||
        quantity <= 0 ||
        rate <= 0
      )
        throw new BadRequestException(
          'Weight and rate must be positive numbers',
        );
      const date = new Date(
        kind === 'purchase'
          ? (dto.purchaseDate ?? current.purchaseDate)
          : (dto.saleDate ?? current.saleDate),
      );
      if (Number.isNaN(date.getTime()))
        throw new BadRequestException('Transaction date is invalid');
      await this.validateVehicle(dto.vehicleId ?? current.vehicleId, manager);
      const method = dto.paymentMethod ?? current.paymentMethod;
      const partyId = dto.partyId ?? current.partyId;
      const dateOnly = Object.keys(dto).every(
        (key) => key === (kind === 'purchase' ? 'purchaseDate' : 'saleDate'),
      );
      // Date-only edits preserve financing and settlement amounts.
      if (dateOnly) {
        await manager.update(
          StockMovement,
          {
            departmentId: this.brokerageDepartmentId,
            sourceType: kind,
            sourceId: id,
          },
          { movementDate: date },
        );
        await manager.update(
          LedgerEntry,
          {
            departmentId: this.brokerageDepartmentId,
            sourceType: kind,
            sourceId: id,
          },
          { entryDate: date.toISOString().slice(0, 10) },
        );
        Object.assign(
          record,
          kind === 'purchase'
            ? { purchaseDate: date, updatedBy: actorId }
            : { saleDate: date, updatedBy: actorId },
        );
        return kind === 'purchase'
          ? manager.save(BrokeragePurchase, record as BrokeragePurchase)
          : manager.save(BrokerageSale, record as BrokerageSale);
      }
      const selection = dateOnly
        ? {}
        : paymentAccountLink({
            paymentMethod: method,
            cashAccountId:
              method === 'cash'
                ? (dto.cashAccountId ??
                  current.cashAccountId ??
                  (await this.ledgerService.getAdminCashAccountId(manager)))
                : undefined,
            bankAccountId:
              method === 'bank'
                ? (dto.bankAccountId ?? current.bankAccountId)
                : undefined,
            bankTransactionMethod:
              dto.bankTransactionMethod ?? current.bankTransactionMethod,
            chequeNumber: dto.chequeNumber ?? current.chequeNumber,
            appReference: dto.appReference ?? current.appReference,
          });
      const total = (quantity * rate).toFixed(2);
      const payment = resolveTransactionPayment({
        totalAmount: total,
        enteredAmount:
          kind === 'purchase'
            ? (method === 'credit' ? 0 : (dto.amountPaid ?? Number(current.amountPaid)))
            : (dto.amountReceived ?? Number(current.amountReceived)),
        paymentMethod: method,
        partyId,
        amountLabel: kind === 'purchase' ? 'Amount paid' : 'Amount received',
      });
      if (kind === 'purchase' && !dateOnly) {
        const linked = await manager.findOne(InvestmentAssignment, {
          where: [
            { purchaseId: id, status: InvestmentAssignmentStatus.ACTIVE },
            { purchaseId: id, status: InvestmentAssignmentStatus.SETTLED },
          ],
        });
        if (linked)
          throw new ConflictException(
            'Cancel the linked investment assignment before editing this purchase',
          );
      }
      const source =
        kind === 'purchase'
          ? StockMovementSourceEnum.PURCHASE
          : StockMovementSourceEnum.SALE;
      if (
        quantity !== Number(current.quantityKg) ||
        (kind === 'purchase' && rate !== Number(current.ratePerKg))
      ) {
        const { currentWac } = await this.inventoryService.amendSourceMovement(
          this.brokerageDepartmentId,
          source,
          id,
          quantity,
          rate,
          date,
          manager,
        );
        if (kind === 'sale') {
          current.commissionPerKg = (rate - currentWac).toFixed(2);
          current.commissionAmount = ((rate - currentWac) * quantity).toFixed(
            2,
          );
        }
      } else
        await manager.update(
          StockMovement,
          {
            departmentId: this.brokerageDepartmentId,
            sourceType: source,
            sourceId: id,
          },
          { movementDate: date },
        );
      if (dateOnly)
        await manager.update(
          LedgerEntry,
          { sourceType: kind, sourceId: id },
          { entryDate: date.toISOString().slice(0, 10) },
        );
      else {
        await this.ledgerService.reverseSource(kind, id, actorId, manager);
        const base = {
          departmentId: this.brokerageDepartmentId,
          sourceType: kind,
          sourceId: id,
          entryDate: date,
          createdBy: actorId,
          description: dto.description ?? current.description,
        };
        const entries: PostEntryDto[] = [
          {
            ...base,
            accountCode: kind === 'purchase' ? 'cogs' : 'revenue',
            entryType: kind === 'purchase' ? 'debit' : 'credit',
            amount: total,
          },
        ];
        if (payment.settledValue > 0)
          entries.push({
            ...base,
            ...selection,
            accountCode: method === 'bank' ? 'bank' : 'cash',
            entryType: kind === 'purchase' ? 'credit' : 'debit',
            amount: payment.settledAmount,
          });
        if (payment.outstandingValue > 0)
          entries.push({
            ...base,
            partyId,
            accountCode:
              kind === 'purchase' ? 'accounts_payable' : 'accounts_receivable',
            entryType: kind === 'purchase' ? 'credit' : 'debit',
            amount: payment.outstandingAmount,
          });
        await this.ledgerService.post(entries, manager);
      }
      if (
        kind === 'sale' &&
        quantity === Number(current.quantityKg) &&
        rate !== Number(current.ratePerKg)
      ) {
        const costRate =
          Number(current.ratePerKg) - Number(current.commissionPerKg);
        current.commissionPerKg = (rate - costRate).toFixed(2);
        current.commissionAmount = ((rate - costRate) * quantity).toFixed(2);
      }
      Object.assign(record, {
        quantityKg: quantity.toFixed(3),
        ratePerKg: rate.toFixed(2),
        totalAmount: total,
        outstandingAmount: payment.outstandingAmount,
        paymentMethod: method,
        partyId,
        ...(dateOnly
          ? {}
          : {
              cashAccountId: null,
              bankAccountId: null,
              bankTransactionMethod: null,
              chequeNumber: null,
              appReference: null,
              ...selection,
            }),
        updatedBy: actorId,
        ...(dto.vehicleId !== undefined ? { vehicleId: dto.vehicleId } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(kind === 'purchase'
          ? { amountPaid: payment.settledAmount, purchaseDate: date }
          : { amountReceived: payment.settledAmount, saleDate: date }),
      });
      return kind === 'purchase'
        ? manager.save(BrokeragePurchase, record as BrokeragePurchase)
        : manager.save(BrokerageSale, record as BrokerageSale);
    });
  }

  async deleteSale(id: string, actorId: string) {
    return this.dataSource.transaction(async (manager) => {
      const sale = await manager.findOne(BrokerageSale, { where: { id } });
      if (!sale) throw new NotFoundException('Brokerage sale not found');
      if (sale.status === 'cancelled')
        throw new BadRequestException('Brokerage sale is already cancelled');
      const mirroredPurchase = await manager.findOne(SupplyPurchase, {
        where: { sourceBrokerageSaleId: id },
      });
      if (mirroredPurchase && mirroredPurchase.status !== 'cancelled') {
        await this.inventoryService.reverseSourceMovement(
          this.supplyDepartmentId,
          StockMovementSourceEnum.INTERNAL_TRANSFER,
          mirroredPurchase.id,
          manager,
        );
        await this.ledgerService.reverseSource(
          'internal_transfer',
          mirroredPurchase.id,
          actorId,
          manager,
        );
        await manager.update(SupplyPurchase, mirroredPurchase.id, {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: actorId,
          updatedBy: actorId,
        });
      }
      await this.inventoryService.reverseSourceMovement(
        this.brokerageDepartmentId,
        StockMovementSourceEnum.SALE,
        id,
        manager,
      );
      await this.ledgerService.reverseSource('sale', id, actorId, manager);
      await manager.update(BrokerageSale, id, {
        status: BrokerageSaleStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledBy: actorId,
        updatedBy: actorId,
      });
    });
  }

  async getStock() {
    this.ensureBrokerageDepartment();
    return this.inventoryService.getBalance(this.brokerageDepartmentId);
  }

  async createStockWriteoff(dto: Partial<any>, createdBy: string) {
    this.ensureBrokerageDepartment();
    if (!dto.quantityKg || !dto.ratePerKg || !dto.writeoffDate || !dto.reason) {
      throw new BadRequestException(
        'quantityKg, ratePerKg, writeoffDate, and reason are required',
      );
    }
    const savedWriteoff = await this.dataSource.transaction((manager) =>
      this.inventoryService.createWriteoff(
        { ...dto, departmentId: this.brokerageDepartmentId },
        createdBy,
        manager,
      ),
    );
    if (this.invoicesService && this.notificationsService)
      await publishBusinessDocument(
        this.invoicesService,
        this.notificationsService,
        {
          invoiceType: 'writeoff',
          departmentId: savedWriteoff.departmentId,
          sourceType: StockMovementSourceEnum.STOCK_WRITEOFF,
          sourceId: savedWriteoff.id,
          lineItems: [
            {
              description: savedWriteoff.reason,
              qty: Number(savedWriteoff.quantityKg),
              unit: 'kg',
              rate:
                Number(savedWriteoff.valuationAmount) /
                Number(savedWriteoff.quantityKg),
              amount: Number(savedWriteoff.valuationAmount),
            },
          ],
          subtotal: Number(savedWriteoff.valuationAmount),
          totalAmount: Number(savedWriteoff.valuationAmount),
          notes: savedWriteoff.note,
          issuedAt: new Date(savedWriteoff.writeoffDate).toISOString(),
        },
        createdBy,
        {
          type: 'writeoff',
          title: 'Brokerage Stock Write-off',
          message: `${savedWriteoff.quantityKg}kg written off`,
          context: {
            amount: savedWriteoff.valuationAmount,
            date: String(savedWriteoff.writeoffDate),
            status: 'Recorded',
          },
        },
        this.logger,
      );
    return savedWriteoff;
  }
  listStockWriteoffs() {
    this.ensureBrokerageDepartment();
    return this.inventoryService.listWriteoffs(this.brokerageDepartmentId);
  }
  getStockWriteoff(id: string) {
    this.ensureBrokerageDepartment();
    return this.inventoryService.getWriteoff(id, this.brokerageDepartmentId);
  }
  updateStockWriteoff(id: string, dto: any, actorId: string) {
    this.ensureBrokerageDepartment();
    return this.dataSource.transaction((manager) =>
      this.inventoryService.updateWriteoff(
        id,
        this.brokerageDepartmentId,
        dto,
        actorId,
        manager,
      ),
    );
  }
  async deleteStockWriteoff(id: string, actorId: string) {
    this.ensureBrokerageDepartment();
    await this.dataSource.transaction((manager) =>
      this.inventoryService.deleteWriteoff(
        id,
        this.brokerageDepartmentId,
        actorId,
        manager,
      ),
    );
    return { success: true };
  }

  async getProfitLoss(from?: string, to?: string) {
    this.ensureBrokerageDepartment();
    const fromDate = from ?? '1970-01-01';
    const toDate = to ?? new Date().toISOString().slice(0, 10);

    // Transaction tables are authoritative for operational P&L. Historical
    // ledgers may contain duplicated postings from imports or retries.
    const revenue = await this.brokerageRepository.sumActiveSaleTotal(from, to);
    const cogs = await this.brokerageRepository.sumActivePurchaseTotal(
      from,
      to,
    );
    const operatingExpenses = this.expensesService
      ? await this.expensesService.sumTotal(
          this.brokerageDepartmentId,
          from,
          to,
        )
      : await this.ledgerService.sumByAccount(
          this.brokerageDepartmentId,
          'operating_expense',
          fromDate,
          toDate,
          'debit',
        );
    const payrollExpenses = await this.ledgerService.sumByAccount(
      this.brokerageDepartmentId,
      'payroll_expense',
      fromDate,
      toDate,
      'debit',
    );

    const netProfit = (
      parseFloat(revenue) -
      parseFloat(cogs) -
      parseFloat(operatingExpenses) -
      parseFloat(payrollExpenses)
    ).toFixed(2);
    const [purchaseQuantityKg, saleQuantityKg, shrinkageKg] = await Promise.all(
      [
        this.brokerageRepository.sumActivePurchaseQuantity(from, to),
        this.brokerageRepository.sumActiveSaleQuantity(from, to),
        this.inventoryService.sumWriteoffQuantity(
          this.brokerageDepartmentId,
          fromDate,
          toDate,
        ),
      ],
    );

    const accountNetProfit =
      await this.ledgerService.getDepartmentNetProfitAccountBalance(
        this.brokerageDepartmentId,
        from,
        to,
      );
    return {
      revenue,
      cogs,
      operatingExpenses,
      payrollExpenses,
      netProfit: accountNetProfit ?? netProfit,
      purchaseQuantityKg,
      saleQuantityKg,
      shrinkageKg,
    };
  }
}
