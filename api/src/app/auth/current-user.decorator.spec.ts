import type { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { CurrentUser } from './current-user.decorator.js';

type Factory = (data: unknown, context: ExecutionContext) => unknown;

/** The function Nest calls to fill a parameter marked `@CurrentUser()`. */
function currentUserFactory(): Factory {
  class Routes {
    route(@CurrentUser() _userId: string): void {}
  }
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, Routes, 'route') as
    Record<string, { factory: Factory }> | undefined;
  const [entry] = Object.values(args ?? {});
  if (!entry) throw new Error('@CurrentUser() registered no parameter');
  return entry.factory;
}

function contextWith(request: object): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('@CurrentUser()', () => {
  it('AC-1: gives the Clerk user ID the guard stored', () => {
    const request = { auth: { userId: 'user_123' } };
    expect(currentUserFactory()(undefined, contextWith(request))).toBe(
      'user_123',
    );
  });

  it('AC-1: fails loudly on a route the guard skipped', () => {
    expect(() => currentUserFactory()(undefined, contextWith({}))).toThrow(
      /signed-in/,
    );
  });
});
