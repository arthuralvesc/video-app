import { Prisma } from '../src/db/generated/client.js';
import { prisma, truncateAll } from './support/db.js';

const stages = [
  'NORMALIZE',
  'EXTRACT_AUDIO',
  'TRANSCRIBE',
  'ENRICH',
  'EMBED',
] as const;

function createVideo(data: Partial<Prisma.VideoCreateInput> = {}) {
  return prisma.video.create({
    data: {
      ownerId: 'user_test',
      title: 'A video',
      sizeBytes: 1_000n,
      sourceKey: 'videos/x/source',
      ...data,
    },
  });
}

beforeEach(async () => {
  await truncateAll();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('database schema (plan #5)', () => {
  it('saves a video with its 5 stages and reads them back in ADR 0003 order', async () => {
    const shuffled = [
      'EMBED',
      'NORMALIZE',
      'ENRICH',
      'TRANSCRIBE',
      'EXTRACT_AUDIO',
    ] as const;
    const video = await createVideo({
      stages: { create: shuffled.map((stage) => ({ stage })) },
    });

    const read = await prisma.video.findUniqueOrThrow({
      where: { id: video.id },
      include: { stages: { orderBy: { stage: 'asc' } } },
    });

    expect(read.state).toBe('PENDING_UPLOAD');
    expect(read.stages.map((s) => s.stage)).toEqual(stages);
    for (const stage of read.stages) {
      expect(stage).toMatchObject({
        state: 'PENDING',
        attempts: 0,
        error: null,
      });
    }
  });

  it('rejects a second row for the same video and stage', async () => {
    const video = await createVideo({
      stages: { create: [{ stage: 'NORMALIZE' }] },
    });

    const duplicate = prisma.videoStage.create({
      data: { videoId: video.id, stage: 'NORMALIZE' },
    });

    await expect(duplicate).rejects.toMatchObject({ code: 'P2002' });
  });

  it('removes the stages when their video is deleted', async () => {
    const video = await createVideo({
      stages: { create: stages.map((stage) => ({ stage })) },
    });

    await prisma.video.delete({ where: { id: video.id } });

    expect(await prisma.videoStage.count()).toBe(0);
  });

  it('keeps durationMs and sizeBytes whole, including a size above 2 GiB', async () => {
    const tenGb = 10_000_000_000n;
    const video = await createVideo({
      sizeBytes: tenGb,
      durationMs: 7_200_000,
    });

    const read = await prisma.video.findUniqueOrThrow({
      where: { id: video.id },
    });

    expect(read.sizeBytes).toBe(tenGb);
    expect(read.durationMs).toBe(7_200_000);
  });

  it('has the vector extension in the migrated test database', async () => {
    const rows = await prisma.$queryRaw<{ extname: string; db: string }[]>`
      SELECT extname, current_database() AS db FROM pg_extension WHERE extname = 'vector'`;

    expect(rows).toEqual([{ extname: 'vector', db: 'videos_test' }]);
  });
});
