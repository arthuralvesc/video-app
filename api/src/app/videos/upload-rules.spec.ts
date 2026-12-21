import {
  MAX_PARTS_IN_FLIGHT,
  MAX_UPLOAD_BYTES,
  PART_SIZE,
  missingParts,
  partCount,
  startUploadSchema,
} from './upload-rules.js';

const valid = { title: 'Talk', sizeBytes: 1000, contentType: 'video/mp4' };
const parse = (overrides: Record<string, unknown>) =>
  startUploadSchema.safeParse({ ...valid, ...overrides });

describe('upload rules', () => {
  it('UP-1: accepts exactly 10 GB', () => {
    expect(MAX_UPLOAD_BYTES).toBe(10_000_000_000);
    expect(parse({ sizeBytes: 10_000_000_000 }).success).toBe(true);
  });

  it.each([10_000_000_001, 0, -1, 1.5, '1000'])(
    'UP-1: rejects a size of %s',
    (sizeBytes) => {
      expect(parse({ sizeBytes }).success).toBe(false);
    },
  );

  it('UP-1: 10 GB gives 299 parts, 1 byte gives 1, exactly 32 MiB gives 1', () => {
    expect(PART_SIZE).toBe(33_554_432);
    expect(partCount(10_000_000_000)).toBe(299);
    expect(partCount(1)).toBe(1);
    expect(partCount(PART_SIZE)).toBe(1);
    expect(partCount(PART_SIZE + 1)).toBe(2);
  });

  it.each([
    'video/mp4',
    'video/quicktime',
    'video/x-matroska',
    'video/3gpp2',
    '',
  ])('UP-1: accepts the declared type %j', (contentType) => {
    expect(parse({ contentType }).success).toBe(true);
  });

  it.each([
    'image/png',
    'application/octet-stream',
    'video/mp4\n',
    'video/€',
    'video/',
    'video/mp4; codecs=avc1',
    `video/${'a'.repeat(95)}`,
  ])('UP-1: rejects the declared type %j', (contentType) => {
    expect(parse({ contentType }).success).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['101 characters', 'a'.repeat(101)],
  ])('UP-1: rejects a title that is %s', (_case, title) => {
    expect(parse({ title }).success).toBe(false);
  });

  it('UP-1: trims the title and accepts 100 characters', () => {
    expect(parse({ title: '  Talk  ' }).data?.title).toBe('Talk');
    expect(parse({ title: ` ${'a'.repeat(100)} ` }).success).toBe(true);
  });

  it('UP-5: parts lost in flight at 50% of 10 GB stay within max(5%, 100 MB)', () => {
    const lost = MAX_PARTS_IN_FLIGHT * PART_SIZE;
    expect(MAX_PARTS_IN_FLIGHT).toBe(2);
    expect(lost).toBeLessThanOrEqual(100_000_000);
    expect(lost).toBeLessThanOrEqual(Math.max(0.05 * 10_000_000_000, 1e8));
  });

  it.each([
    [PART_SIZE * 2 + 1, [], [1, 2, 3]],
    [PART_SIZE * 2 + 1, [1], [2, 3]],
    [PART_SIZE * 2 + 1, [3, 1], [2]],
    [PART_SIZE * 2 + 1, [1, 2, 3], []],
    [1000, [1, 2], []],
  ])(
    'UP-5: a declared size of %i with parts %j stored misses %j',
    (size, stored, missing) => {
      expect(missingParts(size, stored)).toEqual(missing);
    },
  );
});
