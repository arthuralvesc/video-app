import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { verifyToken } from '@clerk/backend';
import { TokenVerificationError } from '@clerk/backend/errors';
import type { Request } from 'express';
import { SETTINGS } from '../../lib/settings/settings.module.js';
import type { Settings } from '../../lib/settings/settings.js';
import { IS_PUBLIC } from './public.decorator.js';

export interface AuthenticatedRequest extends Request {
  auth: { userId: string };
}

/**
 * Requires a Clerk session token on every route not marked `@Public()`
 * (ADR 0008). Tokens are checked offline against CLERK_JWT_KEY and must be
 * issued for WEB_ORIGIN. A refused token is a bare 401 for the client; the
 * server logs only Clerk's reason code, never the token or the error message
 * (it can include the `azp` value). Any other error is a bug: it is logged by
 * name and rethrown, so it surfaces as a 500 instead of passing for a 401.
 */
@Injectable()
export class ClerkAuthGuard implements CanActivate {
  private readonly logger = new Logger(ClerkAuthGuard.name);
  private readonly authorizedParty: string;

  constructor(
    private readonly reflector: Reflector,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {
    this.authorizedParty = new URL(settings.WEB_ORIGIN).origin;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = /^Bearer (\S+)$/.exec(
      request.headers.authorization ?? '',
    )?.[1];
    if (!token) throw new UnauthorizedException();

    try {
      const { sub } = await verifyToken(token, {
        jwtKey: this.settings.CLERK_JWT_KEY,
        authorizedParties: [this.authorizedParty],
      });
      request.auth = { userId: sub };
    } catch (error) {
      if (error instanceof TokenVerificationError) {
        this.logger.warn({ event: 'auth.token_refused', reason: error.reason });
        throw new UnauthorizedException();
      }
      this.logger.error({
        event: 'auth.verification_failed',
        error: error instanceof Error ? error.name : typeof error,
      });
      throw error;
    }
    return true;
  }
}
