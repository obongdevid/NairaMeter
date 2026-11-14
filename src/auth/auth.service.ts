import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from './auth.types';

/**
 * DEV-ONLY identity stub. There is no login: the client states which user it
 * is (x-user-id header / socket handshake auth.userId) and we verify the user
 * exists. When real login is built, only this class changes (e.g. verify a
 * JWT); everything downstream keeps receiving { id, role }.
 */
@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async authenticate(userId: unknown): Promise<AuthUser> {
    if (typeof userId !== 'string' || !userId) {
      throw new UnauthorizedException('Missing user id');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    if (!user) throw new UnauthorizedException('Unknown user');
    return user;
  }
}
