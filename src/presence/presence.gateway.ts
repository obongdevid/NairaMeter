import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { allowedOrigins } from '../common/cors';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { PresenceService } from './presence.service';

export const ADMINS_ROOM = 'admins';
export const userRoom = (userId: string) => `user:${userId}`;

@WebSocketGateway({
  cors: {
    origin: allowedOrigins(),
  },
})
export class PresenceGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(PresenceGateway.name);

  @WebSocketServer() server: Server;

  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    private readonly presence: PresenceService,
  ) {}

  /** Client connects with: io(url, { auth: { userId } }) */
  async handleConnection(client: Socket) {
    try {
      const user = await this.auth.authenticate(client.handshake.auth?.userId);
      client.data.userId = user.id;

      await client.join(userRoom(user.id));
      if (user.role === 'ADMIN') await client.join(ADMINS_ROOM);

      const firstSession = await this.presence.connect(user.id, client.id);
      const row = await this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { id: true, name: true, balanceKobo: true },
      });

      client.emit('connected', { userId: user.id, balanceKobo: row.balanceKobo });

      if (firstSession) {
        this.emitToAdmins('presence:online', {
          userId: row.id,
          name: row.name,
          balanceKobo: row.balanceKobo,
          onlineSince: new Date().toISOString(),
        });
      }
      this.logger.log(`+ ${user.role} ${user.id} (${client.id})`);
    } catch (err) {
      this.logger.warn(`Rejected socket ${client.id}: ${(err as Error).message}`);
      client.emit('auth:error', { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  async handleDisconnect(client: Socket) {
    try {
      const result = await this.presence.disconnect(client.id);
      if (result?.offline) {
        this.emitToAdmins('presence:offline', { userId: result.userId });
      }
      if (result) this.logger.log(`- ${result.userId} (${client.id})`);
    } catch (err) {
      this.logger.error(`Disconnect handling failed: ${(err as Error).message}`);
    }
  }

  // Used by the billing engine (next PR) to push live updates.
  emitToUser(userId: string, event: string, payload: unknown) {
    this.server.to(userRoom(userId)).emit(event, payload);
  }

  /** Broadcast to every connected client (e.g. global billing changes). */
  emitToAll(event: string, payload: unknown) {
    this.server.emit(event, payload);
  }

  emitToAdmins(event: string, payload: unknown) {
    this.server.to(ADMINS_ROOM).emit(event, payload);
  }
}
