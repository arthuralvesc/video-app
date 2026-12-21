import { PAGE_SIZE, cursorSchema, encodeCursor } from './library-rules.js';

const position = {
  createdAt: new Date('2026-12-21T10:00:00.123Z'),
  id: '3f0c8a52-6a0e-4d0b-9c1e-2b7d5f1a9e64',
};
const encode = (value: string) => Buffer.from(value).toString('base64url');

describe('library rules', () => {
  it('AC-2: a page holds 50 videos', () => {
    expect(PAGE_SIZE).toBe(50);
  });

  it('AC-2: a cursor is URL-safe and decodes to the same position', () => {
    const cursor = encodeCursor(position);

    expect(cursor).toMatch(/^[\w-]+$/);
    expect(cursorSchema.parse(cursor)).toEqual(position);
  });

  it.each([
    ['empty', ''],
    ['not base64url JSON', 'nonsense'],
    ['not a string', ['a', 'b']],
    ['another JSON value', encode('null')],
    ['missing its id', encode('[1]')],
    ['holding a malformed id', encode('[1,"abc"]')],
    ['holding a text time', encode(`["now","${position.id}"]`)],
    ['before 1970', encode(`[-1,"${position.id}"]`)],
    ['after year 9999', encode(`[253402300800000,"${position.id}"]`)],
  ])('AC-2: refuses a cursor that is %s', (_case, cursor) => {
    expect(cursorSchema.safeParse(cursor).success).toBe(false);
  });
});
