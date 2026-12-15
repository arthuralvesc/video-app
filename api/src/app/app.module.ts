import { Module } from '@nestjs/common';
import { SettingsModule } from '../lib/settings/settings.module.js';

@Module({ imports: [SettingsModule] })
export class AppModule {}
