import { Test } from '@nestjs/testing';
import { AppModule } from '../app/app.module.js';
import { HealthController } from '../app/health/health.controller.js';
import { SettingsModule } from '../lib/settings/settings.module.js';
import { loadSettings } from '../lib/settings/settings.js';
import { DbModule } from './db.module.js';
import { PrismaService } from './prisma.service.js';

// Nothing listens on port 1, so any attempt to connect would fail.
const unreachable = loadSettings({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://app:app@localhost:1/videos',
});

describe('DbModule (plan #5)', () => {
  it('provides a Prisma client built from the settings', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SettingsModule.forRoot(unreachable), DbModule],
    }).compile();

    // Prisma 7 clients are proxies, so `instanceof PrismaClient` is false.
    const prisma = moduleRef.get(PrismaService);
    expect(prisma.video).toBeDefined();
    expect(prisma.videoStage).toBeDefined();
  });

  it('disconnects when the app shuts down', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [SettingsModule.forRoot(unreachable), DbModule],
    }).compile();
    const app = await moduleRef.createNestApplication().init();
    const disconnect = vi.spyOn(moduleRef.get(PrismaService), '$disconnect');

    await app.close();

    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('keeps the health check working when the database is down', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(unreachable)],
    }).compile();
    const app = await moduleRef.createNestApplication().init();

    expect(moduleRef.get(PrismaService).video).toBeDefined();
    expect(moduleRef.get(HealthController).check()).toEqual({ status: 'ok' });
    await app.close();
  });
});
