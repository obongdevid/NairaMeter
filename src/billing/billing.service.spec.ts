import { BillingService } from './billing.service';

const NOW = new Date('2026-11-14T10:05:00Z');

function setup(opts: {
  candidates?: unknown[];
  tx?: Partial<Record<'updateMany' | 'findUniqueOrThrow', jest.Mock>>;
  txError?: unknown;
  balanceOutsideTx?: number;
}) {
  const created = {
    id: 't1',
    amountKobo: 100,
    balanceAfterKobo: 900,
    createdAt: NOW,
  };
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
      findMany: jest.fn().mockResolvedValue(
        opts.candidates ?? [{ id: 'u1', name: 'Ada', billingConfig: null }],
      ),
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ balanceKobo: opts.balanceOutsideTx ?? 0 }),
    },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => {
      if (opts.txError) throw opts.txError;
      return cb(tx);
    }),
  };
  const gateway = { emitToUser: jest.fn(), emitToAdmins: jest.fn() };
  const service = new BillingService(prisma as never, gateway as never);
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

  it('skips users whose billing is disabled or has no rate', async () => {
    const { service, prisma } = setup({
      candidates: [
        { id: 'u1', name: 'A', billingConfig: { enabled: false, rateKobo: 100, timezone: 'Africa/Lagos' } },
        { id: 'u2', name: 'B', billingConfig: { enabled: true, rateKobo: 0, timezone: 'Africa/Lagos' } },
      ],
    });
    await service.billOnlineUsers(NOW);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('uses the per-user rate', async () => {
    const { service, tx } = setup({
      candidates: [
        { id: 'u1', name: 'A', billingConfig: { enabled: true, rateKobo: 250, timezone: 'Africa/Lagos', windowStart: null, windowEnd: null } },
      ],
    });
    await service.billOnlineUsers(NOW);
    expect(tx.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { balanceKobo: { decrement: 250 } } }),
    );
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

  it('locks out right after the last affordable minute, and clearLock reports it', async () => {
    const { service, gateway } = setup({
      tx: { findUniqueOrThrow: jest.fn().mockResolvedValue({ balanceKobo: 40 }) },
    });
    await service.billOnlineUsers(NOW);
    expect(gateway.emitToUser).toHaveBeenCalledWith('u1', 'wallet:locked', { balanceKobo: 40 });
    expect(service.clearLock('u1')).toBe(true);
    expect(service.clearLock('u1')).toBe(false);
  });
});
