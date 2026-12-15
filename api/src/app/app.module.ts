import { Module } from '@nestjs/common';
import { SettingsModule } from '../lib/settings/settings.module.js';
import { HealthController } from './health/health.controller.js';

@Module({ imports: [SettingsModule], controllers: [HealthController] })
export class AppModule {}
