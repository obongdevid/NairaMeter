import { BadRequestException } from '@nestjs/common';
import { BillingSettingsService } from './billing-settings.service';

function setup(current = { id: 1, windowStart: null as number | null, windowEnd: null as number | null }) {
  const prisma = {
    billingSettings: {
      upsert: jest.fn().mockResolvedValue(current),
      update: jest.fn().mockImplementation(async ({ data }) => ({ ...current, ...data })),
    },
  };
  return { service: new BillingSettingsService(prisma as never), prisma };
}

describe('BillingSettingsService.update', () => {
  it.each([
    [{ amountKobo: 0 }],
    [{ amountKobo: 1.5 }],
    [{ amountKobo: 100_001 }],
    [{ enabled: 'yes' }],
    [{ period: 'WEEK' }],
    [{ period: 'hour' }],
    [{ windowStart: 480 }], // end missing
    [{ windowStart: 2000, windowEnd: 100 }],
    [{ timezone: 'Mars/Base' }],
  ])('rejects %j', async (patch) => {
    const { service, prisma } = setup();
    await expect(service.update(patch)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.billingSettings.update).not.toHaveBeenCalled();
  });

  it('applies a valid patch to the single global row', async () => {
    const { service, prisma } = setup();
    const result = await service.update({
      enabled: true,
      amountKobo: 200,
      period: 'HOUR',
      windowStart: 480,
      windowEnd: 1320,
      timezone: 'Africa/Lagos',
    });
    expect(prisma.billingSettings.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: expect.objectContaining({ amountKobo: 200, period: 'HOUR' }),
    });
    expect(result).toMatchObject({ amountKobo: 200, period: 'HOUR' });
  });

  it('allows clearing the window with nulls', async () => {
    const { service } = setup({ id: 1, windowStart: 480, windowEnd: 1320 });
    await expect(service.update({ windowStart: null, windowEnd: null })).resolves.toMatchObject({
      windowStart: null,
      windowEnd: null,
    });
  });
});
