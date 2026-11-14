import { BillingService } from './billing.service';

const NOW = new Date('2026-11-14T10:05:00Z');
const MIN_SETTINGS = {
  enabled: true,
  amountKobo: 100,
  period: 'MINUTE',
  windowStart: null,
  windowEnd: null,
  timezone: 'Africa/Lagos',
};

function setup(opts: {
  settings?: Record<string, unknown>;
  online?: unknown[];
  lastDebits?: { userId: string; _max: { createdAt: Date | null } }[];
  tx?: Partial<Record<'updateMany' | 'findUniqueOrThrow', jest.Mock>>;
  txError?: unknown;
  balanceOutsideTx?: number;
}) {
  const created = { id: 't1', amountKobo: 100, balanceAfterKobo: 900, createdAt: NOW };
  const tx = {
    user: {
      updateMany: opts.tx?.updateMany ?? jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow:
        opts.tx?.findUniqueOrThrow ?? jest.fn().mockResolvedValue({ balanceKobo: 900 }),
    },
    transaction: { create: jest.fn().mockResolvedValue(created) },
  };
  const prisma = {
    user: {
      findMany: jest.fn().mockResolvedValue(opts.online ?? [{ id: 'u1', name: 'Ada' }]),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ balanceKobo: opts.balanceOutsideTx ?? 0 }),
    },
    transaction: { groupBy: jest.fn().mockResolvedValue(opts.lastDebits ?? []) },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => {
      if (opts.txError) throw opts.txError;
      return cb(tx);
    }),
  };
  const gateway = { emitToUser: jest.fn(), emitToAdmins: jest.fn() };
  const settings = { get: jest.fn().mockResolvedValue({ ...MIN_SETTINGS, ...opts.settings }) };
  const service = new BillingService(prisma as never, gateway as never, settings as never);
  return { service, prisma, gateway, tx };
}

describe('BillingService', () => {
  it('debits an online user and pushes the update to them and to admins', async () => {
    const { service, gateway, tx } = setup({});
    await service.billOnlineUsers(NOW);

    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', balanceKobo: { gte: 100 } },
      data: { balanceKobo: { decrement: 100 } },
    });
    expect(gateway.emitToUser).toHaveBeenCalledWith(
      'u1',
      'balance:update',
      expect.objectContaining({ balanceKobo: 900 }),
    );
    expect(gateway.emitToAdmins).toHaveBeenCalledWith(
      'debit:created',
      expect.objectContaining({ userId: 'u1', amountKobo: 100, balanceAfterKobo: 900 }),
    );
  });

  it('does nothing when the same minute was already billed (P2002)', async () => {
    const { service, gateway } = setup({ txError: { code: 'P2002' } });
    await service.billOnlineUsers(NOW);
    expect(gateway.emitToUser).not.toHaveBeenCalled();
    expect(gateway.emitToAdmins).not.toHaveBeenCalled();
  });

  it('bills nobody when billing is switched off globally', async () => {
    const { service, prisma } = setup({ settings: { enabled: false } });
    await service.billOnlineUsers(NOW);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('bills nobody outside the global billing window', async () => {
    // 10:05Z = 11:05 Lagos, window 22:00-23:00
    const { service, prisma } = setup({ settings: { windowStart: 1320, windowEnd: 1380 } });
    await service.billOnlineUsers(NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('uses the global amount for every customer', async () => {
    const { service, tx } = setup({
      settings: { amountKobo: 250 },
      online: [{ id: 'u1', name: 'A' }, { id: 'u2', name: 'B' }],
    });
    await service.billOnlineUsers(NOW);
    expect(tx.user.updateMany).toHaveBeenCalledTimes(2);
    expect(tx.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { balanceKobo: { decrement: 250 } } }),
    );
  });

  describe('hourly billing', () => {
    const hourly = { period: 'HOUR', amountKobo: 200 };

    it('charges a customer who has never been charged', async () => {
      const { service, tx } = setup({ settings: hourly });
      await service.billOnlineUsers(NOW);
      expect(tx.user.updateMany).toHaveBeenCalledTimes(1);
    });

    it('skips a customer charged less than an hour ago', async () => {
      const { service, prisma } = setup({
        settings: hourly,
        lastDebits: [{ userId: 'u1', _max: { createdAt: new Date('2026-11-14T09:30:00Z') } }],
      });
      await service.billOnlineUsers(NOW);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('charges again once a full hour has passed', async () => {
      const { service, tx } = setup({
        settings: hourly,
        lastDebits: [{ userId: 'u1', _max: { createdAt: new Date('2026-11-14T09:05:00Z') } }],
      });
      await service.billOnlineUsers(NOW);
      expect(tx.user.updateMany).toHaveBeenCalledTimes(1);
    });
  });

  it('locks the user out once, when funds are insufficient', async () => {
    const { service, gateway } = setup({
      tx: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      balanceOutsideTx: 0,
    });
    await service.billOnlineUsers(NOW);
    await service.billOnlineUsers(new Date('2026-11-14T10:06:00Z'));

    const locks = gateway.emitToUser.mock.calls.filter((c) => c[1] === 'wallet:locked');
    expect(locks).toHaveLength(1);
    expect(gateway.emitToUser).not.toHaveBeenCalledWith('u1', 'balance:update', expect.anything());
  });

  it('per-minute billing locks out right after the last affordable minute', async () => {
    const { service, gateway } = setup({
      tx: { findUniqueOrThrow: jest.fn().mockResolvedValue({ balanceKobo: 40 }) },
    });
    await service.billOnlineUsers(NOW);
    expect(gateway.emitToUser).toHaveBeenCalledWith('u1', 'wallet:locked', { balanceKobo: 40 });
    expect(service.clearLock('u1')).toBe(true);
    expect(service.clearLock('u1')).toBe(false);
  });

  it('hourly billing does not lock a customer who just paid, even if low', async () => {
    const { service, gateway } = setup({
      settings: { period: 'HOUR', amountKobo: 200 },
      tx: { findUniqueOrThrow: jest.fn().mockResolvedValue({ balanceKobo: 40 }) },
    });
    await service.billOnlineUsers(NOW);
    const locks = gateway.emitToUser.mock.calls.filter((c) => c[1] === 'wallet:locked');
    expect(locks).toHaveLength(0);
  });
});
