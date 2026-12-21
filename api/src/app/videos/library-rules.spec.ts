import {
  cursorSchema,
  editVideoSchema,
  encodeCursor,
} from './library-rules.js';

const position = {
  createdAt: new Date('2026-12-21T10:00:00.123Z'),
  id: '3f0c8a52-6a0e-4d0b-9c1e-2b7d5f1a9e64',
};
const encode = (value: string) => Buffer.from(value).toString('base64url');

describe('library rules', () => {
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

  it.each([
    ['a title of 1 character', { title: 'a' }],
    ['a title of 100 characters', { title: 'a'.repeat(100) }],
    ['a description of 1,000 characters', { description: 'a'.repeat(1000) }],
    ['both fields', { title: 'Aula', description: 'Linha 1\nLinha 2' }],
  ])('AC-5: accepts %s', (_case, body) => {
    expect(editVideoSchema.parse(body)).toEqual(body);
  });

  it('AC-5: trims both fields, and an empty description becomes null', () => {
    expect(
      editVideoSchema.parse({ title: ' Aula ', description: ' Sobre ' }),
    ).toEqual({ title: 'Aula', description: 'Sobre' });
    expect(editVideoSchema.parse({ description: '' })).toEqual({
      description: null,
    });
    expect(editVideoSchema.parse({ description: '  ' })).toEqual({
      description: null,
    });
  });

  it.each([
    ['an empty title', { title: '' }],
    ['a title of only spaces', { title: '   ' }],
    ['a title of 101 characters', { title: 'a'.repeat(101) }],
    ['a title with a NUL character', { title: 'a\0b' }],
    ['a description of 1,001 characters', { description: 'a'.repeat(1001) }],
    ['a description with a NUL character', { description: 'a\0b' }],
    ['an empty body', {}],
    ['no body', undefined],
    ['an unknown field', { title: 'Aula', state: 'READY' }],
  ])('AC-5: refuses %s', (_case, body) => {
    expect(editVideoSchema.safeParse(body).success).toBe(false);
  });
});
