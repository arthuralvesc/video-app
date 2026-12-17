import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from './clerk-auth.guard.js';

/** The Clerk user ID of the caller, set by `ClerkAuthGuard`. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context
      .switchToHttp()
      .getRequest<Partial<AuthenticatedRequest>>();
    if (!request.auth) {
      // A programming error: @CurrentUser() on a @Public() route.
      throw new Error('@CurrentUser() needs a signed-in route');
    }
    return request.auth.userId;
  },
);
