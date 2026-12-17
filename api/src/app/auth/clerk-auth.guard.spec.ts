import { generateKeyPairSync } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { Logger, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { signTestToken, testJwtPublicKey } from '../../../test/support/auth.js';
import { loadSettings } from '../../lib/settings/settings.js';
import {
  type AuthenticatedRequest,
  ClerkAuthGuard,
} from './clerk-auth.guard.js';
import { Public } from './public.decorator.js';

// The real verifyToken, unless a test swaps in a failure of its own.
const clerk = vi.hoisted(() => ({ failWith: undefined as Error | undefined }));
vi.mock('@clerk/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@clerk/backend')>();
  return {
    ...actual,
    verifyToken: (...args: Parameters<typeof actual.verifyToken>) => {
      if (clerk.failWith) return Promise.reject(clerk.failWith);
      return actual.verifyToken(...args);
    },
  };
});

class Routes {
  @Public()
  open(): void {}

  closed(): void {}
}

const settings = loadSettings({
  NODE_ENV: 'test',
  CLERK_JWT_KEY: testJwtPublicKey,
});
const guard = new ClerkAuthGuard(new Reflector(), settings);

function contextFor(
  handler: 'open' | 'closed',
  authorization?: string,
): { context: ExecutionContext; request: Partial<AuthenticatedRequest> } {
  const request = {
    headers: authorization === undefined ? {} : { authorization },
  } as Partial<AuthenticatedRequest>;
  const context = {
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

describe('ClerkAuthGuard', () => {
  it('AC-1: lets a @Public() route through without a token', async () => {
    await expect(guard.canActivate(contextFor('open').context)).resolves.toBe(
      true,
    );
  });

  it.each([
    ['no header', undefined],
    ['a non-Bearer header', `Basic ${signTestToken()}`],
    ['a malformed token', 'Bearer not.a.token'],
    ['an empty Bearer token', 'Bearer '],
  ])('AC-1: refuses %s with a plain 401', async (_case, header) => {
    const { context } = contextFor('closed', header);
    const refusal = guard.canActivate(context);
    await expect(refusal).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(refusal).rejects.toMatchObject({ message: 'Unauthorized' });
  });

  it('AC-1: refuses a token with no authorized party', async () => {
    const { context } = contextFor(
      'closed',
      `Bearer ${signTestToken({ azp: null })}`,
    );
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('AC-1: stores the token subject as the user ID', async () => {
    const token = signTestToken({ sub: 'user_123' });
    const { context, request } = contextFor('closed', `Bearer ${token}`);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.auth).toEqual({ userId: 'user_123' });
  });

  describe('logging a refusal', () => {
    afterEach(() => {
      clerk.failWith = undefined;
      vi.restoreAllMocks();
    });

    it('AC-1: logs the reason, never the token, when a token is refused', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const otherInstanceKey = generateKeyPairSync('rsa', {
        modulusLength: 2048,
      }).privateKey;
      const token = signTestToken({ key: otherInstanceKey });
      const { context } = contextFor('closed', `Bearer ${token}`);

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        message: 'Unauthorized',
      });
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'token-invalid-signature' }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain(token);
    });

    it('AC-1: an unexpected error in verification is logged and not turned into a 401', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});
      const bug = new TypeError('guard bug');
      clerk.failWith = bug;
      const { context } = contextFor('closed', `Bearer ${signTestToken()}`);

      await expect(guard.canActivate(context)).rejects.toBe(bug);
      expect(error).toHaveBeenCalled();
    });
  });
});
