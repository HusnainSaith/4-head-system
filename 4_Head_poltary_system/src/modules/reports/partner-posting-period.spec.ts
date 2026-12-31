import { ReportsService } from './reports.service';
import { ReportsRepository } from './reports.repository';
import { PostPartnerProfitDto } from './dto/post-partner-profit.dto';
import { validate } from 'class-validator';
describe('explicit posting dates', () => {
  it.each([
    {},
    { startDate: '2026-10-01' },
    { endDate: '2026-10-31' },
    { startDate: '2026-11-01', endDate: '2026-10-01' },
    { startDate: '2026-02-30', endDate: '2026-03-01' },
  ])('rejects invalid/missing dates before posting: %j', async (dates) => {
    const postPartnerProfit = jest.fn();
    const service = new ReportsService({
      postPartnerProfit,
    } as unknown as ReportsRepository);
    await expect(
      service.postPartnerProfit(
        'd',
        { ...dates, expectedNetProfit: '10.00' } as PostPartnerProfitDto,
        'owner',
      ),
    ).rejects.toThrow();
    expect(postPartnerProfit).not.toHaveBeenCalled();
  });
  it('requires date-only fields at the API boundary', async () => {
    const dto = Object.assign(new PostPartnerProfitDto(), {
      startDate: '2026-10-01T00:00:00Z',
      endDate: '2026-10-31',
      expectedNetProfit: '10.00',
    });
    expect(
      (await validate(dto)).some((error) => error.property === 'startDate'),
    ).toBe(true);
  });
});
