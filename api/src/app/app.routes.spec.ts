import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import {
  DiscoveryModule,
  DiscoveryService,
  MetadataScanner,
  Reflector,
} from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { loadSettings } from '../lib/settings/settings.js';
import { AppModule } from './app.module.js';
import { IS_PUBLIC } from './auth/public.decorator.js';

/** Every route in the app, as `GET /path`, with whether it skips sign-in. */
async function routes(): Promise<{ route: string; isPublic: boolean }[]> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.forRoot(loadSettings({ NODE_ENV: 'test' })),
      DiscoveryModule,
    ],
  }).compile();
  const reflector = new Reflector();
  const scanner = new MetadataScanner();

  return moduleRef
    .get(DiscoveryService)
    .getControllers()
    .flatMap(({ metatype, instance }) => {
      const controller = metatype as abstract new () => object;
      const prototype = Object.getPrototypeOf(instance) as Record<
        string,
        () => unknown
      >;
      const base = reflector.get<string>(PATH_METADATA, controller);
      return scanner.getAllMethodNames(prototype).flatMap((name) => {
        const handler = prototype[name];
        if (!handler) return [];
        const path = reflector.get<string | undefined>(PATH_METADATA, handler);
        if (path === undefined) return [];
        const method = reflector.get<RequestMethod>(METHOD_METADATA, handler);
        const url = `/${[base, path].filter((p) => p && p !== '/').join('/')}`;
        const isPublic = !!reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
          handler,
          controller,
        ]);
        return [{ route: `${RequestMethod[method]} ${url}`, isPublic }];
      });
    });
}

describe('routes', () => {
  it('AC-1: every route but GET /health needs sign-in', async () => {
    const found = await routes();

    expect(found.map(({ route }) => route)).toEqual(
      expect.arrayContaining([
        'GET /me',
        'POST /videos',
        'GET /videos',
        'GET /videos/:id',
        'PATCH /videos/:id',
        'POST /videos/:id/retry',
      ]),
    );
    expect(
      found.filter(({ isPublic }) => isPublic).map(({ route }) => route),
    ).toEqual(['GET /health']);
  });
});
