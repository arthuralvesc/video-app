import { type DynamicModule, Module } from '@nestjs/common';
import { DbModule } from '../db/db.module.js';
import { SettingsModule } from '../lib/settings/settings.module.js';
import type { Settings } from '../lib/settings/settings.js';
import { AuthModule } from './auth/auth.module.js';
import { HealthController } from './health/health.controller.js';
import { VideosModule } from './videos/videos.module.js';

@Module({ controllers: [HealthController] })
export class AppModule {
  static forRoot(settings: Settings): DynamicModule {
    return {
      module: AppModule,
      imports: [
        SettingsModule.forRoot(settings),
        DbModule,
        AuthModule,
        VideosModule,
      ],
    };
  }
}
