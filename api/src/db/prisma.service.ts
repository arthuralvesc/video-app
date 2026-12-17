import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { SETTINGS } from '../lib/settings/settings.module.js';
import type { Settings } from '../lib/settings/settings.js';
import { PrismaClient } from './generated/client.js';

/** The Prisma client. It connects on first query, so startup needs no database. */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(SETTINGS) settings: Settings) {
    super({
      adapter: new PrismaPg({ connectionString: settings.DATABASE_URL }),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
