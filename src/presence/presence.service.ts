import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PresenceService implements OnModuleInit {
  private readonly logger = new Logger(PresenceService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** A restart drops every socket, so any session still open is stale. */
  async onModuleInit() {
    const { count } = await this.prisma.session.updateMany({
      where: { disconnectedAt: null },
      data: { disconnectedAt: new Date() },
    });
    if (count) this.logger.warn(`Closed ${count} stale session(s) on startup`);
  }

  /** Records a connection. Returns true if this is the user's first open session. */
  async connect(userId: string, socketId: string): Promise<boolean> {
    const open = await this.prisma.session.count({
      where: { userId, disconnectedAt: null },
    });
    await this.prisma.session.create({ data: { userId, socketId } });
    return open === 0;
  }

  /** Closes a session. Returns the userId and whether they are now fully offline. */
  async disconnect(
    socketId: string,
  ): Promise<{ userId: string; offline: boolean } | null> {
    const session = await this.prisma.session.findUnique({ where: { socketId } });
    if (!session || session.disconnectedAt) return null;

    await this.prisma.session.update({
      where: { socketId },
      data: { disconnectedAt: new Date() },
    });
    const open = await this.prisma.session.count({
      where: { userId: session.userId, disconnectedAt: null },
    });
    return { userId: session.userId, offline: open === 0 };
  }

  /** Users with at least one open session. */
  async listOnline() {
    const users = await this.prisma.user.findMany({
      where: { sessions: { some: { disconnectedAt: null } } },
      select: {
        id: true,
        name: true,
        email: true,
        balanceKobo: true,
        sessions: {
          where: { disconnectedAt: null },
          select: { connectedAt: true },
          orderBy: { connectedAt: 'asc' },
          take: 1,
        },
      },
    });
    return users.map(({ sessions, ...u }) => ({
      ...u,
      onlineSince: sessions[0]?.connectedAt ?? null,
    }));
  }
}
