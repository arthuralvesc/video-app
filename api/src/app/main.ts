import { NestFactory } from '@nestjs/core';
import { loadSettings, type Settings } from '../lib/settings/settings.js';
import { AppModule } from './app.module.js';

let settings: Settings;
try {
  settings = loadSettings(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const app = await NestFactory.create(AppModule.forRoot(settings));
app.enableShutdownHooks();
await app.listen(settings.PORT);
