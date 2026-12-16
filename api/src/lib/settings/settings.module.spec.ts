import { Test } from '@nestjs/testing';
import { SETTINGS, SettingsModule } from './settings.module.js';
import { loadSettings, type Settings } from './settings.js';

describe('SettingsModule', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('provides the settings it is given without reading process.env', async () => {
    vi.stubEnv('PORT', 'not-a-port');
    const settings: Settings = loadSettings({ NODE_ENV: 'test' });

    const moduleRef = await Test.createTestingModule({
      imports: [SettingsModule.forRoot(settings)],
    }).compile();

    expect(moduleRef.get(SETTINGS)).toBe(settings);
  });
});
