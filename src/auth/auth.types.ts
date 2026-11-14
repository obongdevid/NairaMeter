import { Request } from 'express';
import { Role } from '../generated/prisma/client';

export interface AuthUser {
  id: string;
  role: Role;
}

export type AuthedRequest = Request & { user: AuthUser };
