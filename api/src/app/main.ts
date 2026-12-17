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
// Only the web app may call the API from a browser. An array makes `cors`
// answer other origins with no allow header (a string would allow everyone).
app.enableCors({
  origin: [new URL(settings.WEB_ORIGIN).origin],
  allowedHeaders: ['Authorization', 'Content-Type'],
});
app.enableShutdownHooks();
await app.listen(settings.PORT);
