import { InventoryService } from './inventory.service';
import { StockMovementSourceEnum as Source } from './enums/stock-movement.enum';

describe('Stock amendments after sales have consumed a purchase', () => {
  let repo: any, manager: any, service: InventoryService;
  beforeEach(() => {
    repo = {
      getBalance: jest
        .fn()
        .mockResolvedValue({ quantityKg: '100.000', wac: '345.0000' }),
      findSourceMovements: jest
        .fn()
        .mockResolvedValue([
          {
            movementType: 'purchase_in',
            quantityKg: '2805.000',
            ratePerKg: '345.0000',
          },
        ]),
      updateBalance: jest.fn(),
      saveMovement: jest.fn(),
    };
    manager = { delete: jest.fn() };
    service = new InventoryService(repo, {} as any);
  });
  it('allows a rate-only edit even when nearly all purchase stock was sold', async () => {
    await service.amendSourceMovement(
      'b',
      Source.PURCHASE,
      'p',
      2805,
      346,
      new Date(),
      manager,
    );
    expect(repo.updateBalance.mock.calls[0][1]).toBe('100.000');
    expect(repo.saveMovement).toHaveBeenCalledWith(
      expect.objectContaining({ quantityKg: '2805.000' }),
      manager,
    );
  });
  it.each([
    [2905, '200.000'],
    [2755, '50.000'],
  ])('applies purchase quantity %s as a delta', async (quantity, expected) => {
    await service.amendSourceMovement(
      'b',
      Source.PURCHASE,
      'p',
      quantity,
      345,
      new Date(),
      manager,
    );
    expect(repo.updateBalance.mock.calls[0][1]).toBe(expected);
  });
  it('rejects a reduction that would leave negative stock without modifying anything', async () => {
    await expect(
      service.amendSourceMovement(
        'b',
        Source.PURCHASE,
        'p',
        2600,
        345,
        new Date(),
        manager,
      ),
    ).rejects.toThrow('insufficient stock');
    expect(repo.updateBalance).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
  });
  it.each([
    [1900, '200.000'],
    [2050, '50.000'],
  ])('applies sale quantity %s as a delta', async (quantity, expected) => {
    repo.findSourceMovements.mockResolvedValue([
      {
        movementType: 'sale_out',
        quantityKg: '2000.000',
        ratePerKg: '345.0000',
      },
    ]);
    await service.amendSourceMovement(
      'b',
      Source.SALE,
      's',
      quantity,
      350,
      new Date(),
      manager,
    );
    expect(repo.updateBalance.mock.calls[0][1]).toBe(expected);
  });
  it('nets prior compensating movements rather than counting all as stock in', async () => {
    repo.findSourceMovements.mockResolvedValue([
      {
        movementType: 'purchase_in',
        quantityKg: '2805.000',
        ratePerKg: '345.0000',
      },
      {
        movementType: 'sale_out',
        quantityKg: '2805.000',
        ratePerKg: '345.0000',
      },
      {
        movementType: 'purchase_in',
        quantityKg: '2905.000',
        ratePerKg: '345.0000',
      },
    ]);
    await service.amendSourceMovement(
      'b',
      Source.PURCHASE,
      'p',
      3005,
      345,
      new Date(),
      manager,
    );
    expect(repo.updateBalance.mock.calls[0][1]).toBe('200.000');
  });
});
