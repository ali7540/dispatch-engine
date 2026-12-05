// T02: configuration validation and the test-resource safety guard.
import { describe, expect, it } from 'vitest';
import { loadSettings, redacted } from '../../src/config/settings.ts';

const base = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://u:p@localhost:5433/dispatch_test',
  REDIS_URL: 'redis://localhost:6380/15',
  JWT_SECRET: 'x'.repeat(32),
};

describe('settings', () => {
  it('loads a valid test config', () => {
    const s = loadSettings(base);
    expect(s.isTest).toBe(true);
    expect(s.cityBbox).toEqual({ minLng: 77.45, minLat: 12.85, maxLng: 77.75, maxLat: 13.1 });
  });

  it('refuses non-test DB when NODE_ENV=test', () => {
    expect(() => loadSettings({ ...base, DATABASE_URL: 'postgres://u:p@localhost:5432/dispatch_dev' })).toThrow(
      'Refusing to run tests against non-test resources',
    );
  });

  it('refuses Redis not on db 15', () => {
    expect(() => loadSettings({ ...base, REDIS_URL: 'redis://localhost:6379/0' })).toThrow('REDIS_URL must use db 15');
  });

  it('fails fast when JWT_SECRET < 32 bytes', () => {
    expect(() => loadSettings({ ...base, JWT_SECRET: 'short' })).toThrow('JWT_SECRET must be at least 32 bytes');
  });

  it('production requires metrics token, secure cookies and no simulator', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@db/dispatch',
      REDIS_URL: 'redis://r:6379/0',
    };
    expect(() => loadSettings(prod)).toThrow('METRICS_TOKEN');
    expect(() => loadSettings({ ...prod, METRICS_TOKEN: 'abcdefgh' })).toThrow('COOKIE_SECURE');
    expect(() =>
      loadSettings({ ...prod, METRICS_TOKEN: 'abcdefgh', COOKIE_SECURE: 'true', SIM_ENABLED: 'true' }),
    ).toThrow('SIM_ENABLED');
  });

  it('redacted() hides secrets and DB passwords', () => {
    const r = redacted(loadSettings(base));
    expect(r.jwtSecret).toBe('***');
    expect(String(r.databaseUrl)).toBe('postgres://u:***@localhost:5433/dispatch_test');
  });
});

describe('LLM settings (T34)', () => {
  it('placeholder or empty LLM key/model count as not set', async () => {
    const { loadSettings } = await import('../../src/config/settings.ts');
    const base = { ...process.env };
    expect(
      loadSettings({ ...base, LLM_API_KEY: 'replace-with-your-ai-studio-key', LLM_MODEL: '' }).llmApiKey,
    ).toBeUndefined();
    expect(loadSettings({ ...base, LLM_API_KEY: 'k-123', LLM_MODEL: 'replace-with-model' }).llmModel).toBeUndefined();
    expect(loadSettings({ ...base, LLM_API_KEY: 'k-123', LLM_MODEL: 'gemini-x' }).llmApiKey).toBe('k-123');
  });
});
