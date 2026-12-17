import { isPublicPath } from './public-path';

describe('isPublicPath', () => {
  it.each(['/sign-in', '/sign-in/factor-one', '/sign-up', '/sign-up/verify'])(
    'AC-1: %s is public',
    (pathname) => {
      expect(isPublicPath(pathname)).toBe(true);
    },
  );

  it.each([
    '/',
    '/sign-input',
    '/sign-upload',
    '/sign-in-x',
    '/videos/sign-in',
  ])('AC-1: %s needs a signed-in user', (pathname) => {
    expect(isPublicPath(pathname)).toBe(false);
  });
});
