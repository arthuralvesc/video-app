import {
  MAX_UPLOAD_BYTES,
  PART_SIZE,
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
});
