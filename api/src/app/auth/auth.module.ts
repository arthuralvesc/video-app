import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ClerkAuthGuard } from './clerk-auth.guard.js';
import { MeController } from './me.controller.js';

/** Sign-in for the whole API: the guard runs on every route. */
@Module({
  controllers: [MeController],
  providers: [{ provide: APP_GUARD, useClass: ClerkAuthGuard }],
})
export class AuthModule {}
