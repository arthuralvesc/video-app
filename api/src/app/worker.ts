import { NestFactory } from '@nestjs/core';
import { loadSettings, type Settings } from '../lib/settings/settings.js';
import { WorkerModule } from './worker/worker.module.js';

let settings: Settings;
try {
  settings = loadSettings(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

try {
  const app = await NestFactory.create(WorkerModule.forRoot(settings), {
    abortOnError: false,
  });
  app.enableShutdownHooks();
  await app.listen(settings.PORT);
} catch (error) {
  // The name only: a database error's message can hold content.
  console.error(`The worker failed to start: ${(error as Error).name}`);
  process.exit(1);
}
