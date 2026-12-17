import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { Request } from 'express';

export type Role = 'CUSTOMER' | 'AGENT' | 'SUPPORT' | 'ADMIN';

/** The signed-in user, set by AuthGuard. */
export interface CurrentUser {
  id: string;
  role: Role;
}

export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';

/** No session needed: register, verify, sign-in, health (US-50). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Only these roles may call the route; anyone else gets FORBIDDEN. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const User = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): CurrentUser =>
    ctx.switchToHttp().getRequest<Request & { user: CurrentUser }>().user,
);
