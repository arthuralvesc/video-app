import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { QueueModule } from '../src/lib/queue/queue.module.js';
import { QueueService } from '../src/lib/queue/queue.service.js';
import { SettingsModule } from '../src/lib/settings/settings.module.js';
import { loadSettings } from '../src/lib/settings/settings.js';
import { prisma, truncateAll } from './support/db.js';
import { clearJobs } from './support/queue.js';
import { testDatabaseUrl } from './support/test-database.js';

const settings = loadSettings({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
});

// Literals, not `QUEUES`, so a changed option fails here.
const normalizeOptions = {
  retryLimit: 0,
  expireInSeconds: 3 * 60 * 60,
  heartbeatSeconds: 120,
  retentionSeconds: 90 * 24 * 60 * 60,
};

const newVideo = {
  ownerId: 'user_test',
  title: 'A video',
  sizeBytes: 1_000n,
  sourceKey: 'videos/x/source',
};

let modules: TestingModule[] = [];

async function createQueueService(role: 'api' | 'worker' = 'api') {
  const module = await Test.createTestingModule({
    imports: [SettingsModule.forRoot(settings), QueueModule.forRoot(role)],
  }).compile();
  modules.push(module);
  return module.get(QueueService);
}

beforeEach(async () => {
  await truncateAll();
  await clearJobs();
  // A killed test run can leave its instance behind.
  await prisma.$executeRaw`DELETE FROM pgboss.instance`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(modules.map((module) => module.close()));
  modules = [];
});

afterAll(() => prisma.$disconnect());

describe('job queue (plan #13)', () => {
  it('starts on the migrated database, whose pg-boss tables match its version', async () => {
    const queue = await createQueueService();
    await queue.ready();

    expect(await queue.boss.detectSchemaDrift()).toMatchObject({ ok: true });
  });

  it('commits a job with its row, carrying only the video ID (US-6)', async () => {
    const queue = await createQueueService();
    await queue.ready();

    const videoId = await prisma.$transaction(async (tx) => {
      const { id } = await tx.video.create({ data: newVideo });
      await queue.send(tx, 'NORMALIZE', { videoId: id });
      return id;
    });

    expect(await prisma.video.count()).toBe(1);
    const jobs = await queue.boss.findJobs('NORMALIZE');
    expect(jobs.map((job) => job.data)).toEqual([{ videoId }]);
    expect(jobs[0]).toMatchObject({ state: 'created', retryLimit: 0 });
  });

  it('leaves neither row nor job when the transaction rolls back', async () => {
    const queue = await createQueueService();
    await queue.ready();

    const rolledBack = prisma.$transaction(async (tx) => {
      const { id } = await tx.video.create({ data: newVideo });
      await queue.send(tx, 'NORMALIZE', { videoId: id });
      throw new Error('rolled back');
    });

    await expect(rolledBack).rejects.toThrow('rolled back');
    expect(await prisma.video.count()).toBe(0);
    expect(await queue.boss.findJobs('NORMALIZE')).toEqual([]);
  });

  it('fails the transaction when pg-boss returns no job ID', async () => {
    const queue = await createQueueService();
    await queue.ready();
    vi.spyOn(queue.boss, 'send').mockResolvedValueOnce(null);

    const unsent = prisma.$transaction(async (tx) => {
      const { id } = await tx.video.create({ data: newVideo });
      await queue.send(tx, 'NORMALIZE', { videoId: id });
    });

    await expect(unsent).rejects.toThrow('no job ID');
    expect(await prisma.video.count()).toBe(0);
  });

  it('shares one start between calls and sets the queue options', async () => {
    const queue = await createQueueService();
    const createQueue = vi.spyOn(queue.boss, 'createQueue');

    await Promise.all([queue.ready(), queue.ready()]);

    expect(createQueue).toHaveBeenCalledTimes(5); // Once per stage.
    expect(await queue.boss.getQueue('NORMALIZE')).toMatchObject(
      normalizeOptions,
    );
  });

  it.each([
    ['NORMALIZE', 3 * 60 * 60],
    ['EXTRACT_AUDIO', 60 * 60],
    ['TRANSCRIBE', 60 * 60],
    ['ENRICH', 15 * 60],
    ['EMBED', 15 * 60],
  ])('has a queue for %s (plan #14)', async (stage, expireInSeconds) => {
    const queue = await createQueueService();
    await queue.ready();

    expect(await queue.boss.getQueue(stage)).toMatchObject({
      ...normalizeOptions,
      expireInSeconds,
    });
  });

  it('replaces the options of an existing queue, also after a stop', async () => {
    const queue = await createQueueService();
    await queue.ready();
    await queue.boss.updateQueue('NORMALIZE', {
      retryLimit: 5,
      expireInSeconds: 60,
      retentionSeconds: 60,
    });

    await queue.stop();
    await queue.ready();

    expect(await queue.boss.getQueue('NORMALIZE')).toMatchObject(
      normalizeOptions,
    );
  });

  it('becomes ready when called while it is stopping', async () => {
    const queue = await createQueueService();
    await queue.ready();

    const stopped = queue.stop();
    await queue.ready();
    await stopped;

    expect(await queue.boss.getQueue('NORMALIZE')).not.toBeNull();
  });

  it('becomes ready after a failed first attempt', async () => {
    const queue = await createQueueService();
    vi.spyOn(queue.boss, 'createQueue').mockRejectedValueOnce(
      new Error('database down'),
    );

    await expect(queue.ready()).rejects.toThrow('database down');
    await queue.ready();

    expect(await queue.boss.getQueue('NORMALIZE')).not.toBeNull();
  });

  it('registers no instance with the API settings, unlike the worker', async () => {
    const api = await createQueueService('api');
    await api.ready();
    expect(await api.boss.getInstances()).toEqual([]);

    const worker = await createQueueService('worker');
    await worker.ready();
    expect(await api.boss.getInstances()).toHaveLength(1);
  });

  it('survives pg-boss errors and warnings, logging only their names (US-6)', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue();
    const { boss } = await createQueueService();

    boss.emit('error', new TypeError('secret title'));
    boss.emit('warning', {
      message: 'secret title',
      data: { type: 'slow_query', sql: 'secret title' },
    });

    expect(error.mock.calls).toEqual([
      [{ event: 'queue.error', error: 'TypeError' }],
    ]);
    expect(warn.mock.calls).toEqual([
      [{ event: 'queue.warning', error: 'slow_query' }],
    ]);
  });
});

describe.each(['api', 'worker'] as const)(
  'overlapping job queue calls run in order, with the %s settings (plan #13)',
  (role) => {
    it('ends open after ready, stop, ready', async () => {
      const queue = await createQueueService(role);

      await Promise.all([queue.ready(), queue.stop(), queue.ready()]);

      expect(await queue.boss.getQueue('NORMALIZE')).not.toBeNull();
    });

    it('ends closed after a stop during the first start', async () => {
      const queue = await createQueueService(role);

      await Promise.all([queue.ready(), queue.stop()]);

      await expect(queue.boss.getQueue('NORMALIZE')).rejects.toThrow('opened');
    });

    it('ends closed after stop, ready, stop', async () => {
      const queue = await createQueueService(role);
      await queue.ready();

      const calls = [queue.stop(), queue.ready()];
      await queue.stop();

      // Checked as soon as the last stop returns, as a closing module would.
      await expect(queue.boss.getQueue('NORMALIZE')).rejects.toThrow('opened');
      await Promise.all(calls);
      await expect(queue.boss.getQueue('NORMALIZE')).rejects.toThrow('opened');
    });
  },
);
