import { loadSettings } from './settings.js';

describe('loadSettings', () => {
  it('applies defaults when variables are missing', () => {
    expect(loadSettings({})).toEqual({ NODE_ENV: 'development', PORT: 3000 });
  });

  it('parses valid values', () => {
    expect(loadSettings({ NODE_ENV: 'production', PORT: '8080' })).toEqual({
      NODE_ENV: 'production',
      PORT: 8080,
    });
  });

  it.each(['abc', '70000', '0', '3.5'])('rejects PORT=%s', (port) => {
    expect(() => loadSettings({ PORT: port })).toThrow(/PORT/);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadSettings({ NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('names every invalid variable and none of their values', () => {
    let message = '';
    try {
      loadSettings({ NODE_ENV: 'secret-env-value', PORT: 'secret-port-value' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/NODE_ENV/);
    expect(message).toMatch(/PORT/);
    expect(message).not.toMatch(/secret-env-value|secret-port-value/);
  });
});
