import { developmentPublishableKey, loadSettings } from './settings';

const production = {
  NODE_ENV: 'production',
  NEXT_PUBLIC_API_URL: 'https://api.example.com',
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_live_Y2xlcmsuZXhhbXBsZS5jb20k',
};

describe('loadSettings', () => {
  it('AC-1: defaults to the local API and the Clerk development key in development', () => {
    expect(loadSettings({ NODE_ENV: 'development' })).toEqual({
      apiUrl: 'http://localhost:4000',
      clerkPublishableKey: developmentPublishableKey,
    });
  });

  it('AC-1: the development key is a Clerk development publishable key', () => {
    expect(developmentPublishableKey).toMatch(/^pk_test_/);
  });

  it('AC-1: reads both variables in production', () => {
    expect(loadSettings(production)).toEqual({
      apiUrl: 'https://api.example.com',
      clerkPublishableKey: production.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    });
  });

  it.each(['NEXT_PUBLIC_API_URL', 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY'])(
    'AC-1: requires %s in production, naming it',
    (name) => {
      expect(() => loadSettings({ ...production, [name]: undefined })).toThrow(
        name,
      );
    },
  );

  it.each([
    ['NEXT_PUBLIC_API_URL', 'not a url'],
    ['NEXT_PUBLIC_API_URL', 'ftp://api.example.com'],
    ['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'sk_test_secret-value'],
    ['NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', ''],
  ])('AC-1: rejects malformed %s=%s', (name, value) => {
    expect(() => loadSettings({ ...production, [name]: value })).toThrow(name);
  });

  it('AC-1: the error names the variable, never its value or CLERK_SECRET_KEY', () => {
    const secret = 'sk_test_do-not-leak';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let message = '';
    try {
      loadSettings({
        ...production,
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: secret,
        CLERK_SECRET_KEY: secret,
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY/);
    expect(message).not.toContain(secret);
    expect(message).not.toContain('CLERK_SECRET_KEY');
    expect(log).not.toHaveBeenCalled();
  });
});
