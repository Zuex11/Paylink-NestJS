import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { CurrentUser, IS_PUBLIC, Role, ROLES } from './auth.decorators';

/**
 * Runs before every route (US-50, D11): a Bearer session token is required
 * except on @Public routes. An expired token is SESSION_EXPIRED (sessions
 * last 15 minutes); a missing or bad one is UNAUTHENTICATED. @Roles then
 * limits who may call the route (FORBIDDEN otherwise).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: CurrentUser }>();
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new Error('UNAUTHENTICATED');
    }
    let payload: { sub: string; role: Role };
    try {
      payload = this.jwt.verify(token);
    } catch (error) {
      throw new Error(
        error instanceof Error && error.name === 'TokenExpiredError'
          ? 'SESSION_EXPIRED'
          : 'UNAUTHENTICATED',
      );
    }
    req.user = { id: payload.sub, role: payload.role };
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES,
      targets,
    );
    if (roles && !roles.includes(payload.role)) {
      throw new Error('FORBIDDEN');
    }
    return true;
  }
}
