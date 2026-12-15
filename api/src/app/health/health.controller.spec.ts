import { Reflector } from '@nestjs/core';
import { IS_PUBLIC } from '../auth/public.decorator.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  it('reports ok', () => {
    expect(new HealthController().check()).toEqual({ status: 'ok' });
  });

  it('is marked public so sign-in can skip it', () => {
    const handler = Object.getOwnPropertyDescriptor(
      HealthController.prototype,
      'check',
    )?.value as () => unknown;
    const isPublic = new Reflector().get<boolean>(IS_PUBLIC, handler);
    expect(isPublic).toBe(true);
  });
});
