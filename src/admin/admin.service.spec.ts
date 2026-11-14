import { BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';

function setup(config = { userId: 'u1', windowStart: null, windowEnd: null }) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1' }) },
    billingConfig: {
      upsert: jest.fn().mockResolvedValue(config),
      update: jest.fn().mockImplementation(async ({ data }) => ({ ...config, ...data })),
    },
  };
  const gateway = { emitToUser: jest.fn(), emitToAdmins: jest.fn() };
  return { service: new AdminService(prisma as never, gateway as never), prisma, gateway };
}

describe('AdminService.updateBilling', () => {
  it.each([
    [{ rateKobo: 0 }],
    [{ rateKobo: 1.5 }],
    [{ rateKobo: 100_001 }],
    [{ enabled: 'yes' }],
    [{ windowStart: 480 }], // end missing
    [{ windowStart: 2000, windowEnd: 100 }],
    [{ timezone: 'Mars/Base' }],
  ])('rejects %j', async (patch) => {
    const { service, prisma } = setup();
    await expect(service.updateBilling('u1', patch)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.billingConfig.update).not.toHaveBeenCalled();
  });

  it('applies a valid patch and notifies the user and admins', async () => {
    const { service, prisma, gateway } = setup();
    const result = await service.updateBilling('u1', {
      enabled: false,
      rateKobo: 200,
      windowStart: 480,
      windowEnd: 1320,
      timezone: 'Africa/Lagos',
    });
    expect(prisma.billingConfig.update).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ rateKobo: 200, enabled: false });
    expect(gateway.emitToUser).toHaveBeenCalledWith('u1', 'billing:config', result);
    expect(gateway.emitToAdmins).toHaveBeenCalledWith('billing:config-updated', result);
  });

  it('allows clearing the window with nulls', async () => {
    const { service } = setup({ userId: 'u1', windowStart: 480 as never, windowEnd: 1320 as never });
    await expect(
      service.updateBilling('u1', { windowStart: null, windowEnd: null }),
    ).resolves.toMatchObject({ windowStart: null, windowEnd: null });
  });
});
