// T36 AC3: the secret scanner must actually find secrets. Planted values are assembled at runtime so no literal
// secret-shaped string is ever committed (the scanner runs over this file too).
import { describe, expect, it } from 'vitest';
import { scanLine } from '../../src/entrypoints/secret-scan.ts';

const j = (...parts: string[]) => parts.join('');
const RANDOM = j('q8Zr', 'T2vLx9', 'Wm4Kp7', 'Hd3Ns6', 'Yb1Fc0');

describe('secret scanner rules', () => {
  it.each([
    ['private-key', j('-----BEGIN RSA ', 'PRIVATE KEY-----')],
    ['aws-access-key', j('const k = "AK', 'IA', 'ABCDEFGHIJKLMNOP"')],
    ['google-api-key', j('LLM_KEY=AI', 'za', 'SyA1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q')],
    ['openai-key', j('key: s', 'k-', RANDOM, 'AbCdEf')],
    ['github-token', j('gh', 'p_', RANDOM, RANDOM.slice(0, 16))],
    ['jwt', j('ey', 'JhbGciOiJIUzI1NiJ9.', 'ey', 'JzdWIiOiIxMjM0NTY3ODkwIn0.', 'dozjgNryP4J3jVmNHl0w5N')],
    ['url-credentials', j('DATABASE_URL=postgres://app:', RANDOM, '@db.prod.example-host.io/app')],
    ['generic-secret', j('JWT_', 'SECRET=', RANDOM)],
    ['generic-secret', j('  apiKey: "', RANDOM, '"')],
  ])('finds %s', (rule, line) => {
    expect(scanLine(line, 'x').map((f) => f.rule)).toContain(rule);
  });

  it('masks the value in findings', () => {
    const [f] = scanLine(j('JWT_', 'SECRET=', RANDOM), 'x');
    expect(f?.masked).not.toContain(RANDOM);
  });

  it.each([
    ['placeholder in .env.example', 'JWT_SECRET=replace-with-at-least-32-random-bytes-xxxx'],
    ['code reading settings', '    llmDailyTokenBudget: e.LLM_DAILY_TOKEN_BUDGET,'],
    ['local dev container URL', 'DATABASE_URL=postgres://dispatch_app:dispatch_app_pw@localhost:5432/dispatch_dev'],
    ['compose service URL', 'REDIS_URL=redis://:pw123456@redis:6379/0'],
    ['low-entropy value', 'RESET_TOKEN_TTL=aaaaaaaaaaaaaaaaaaaaaaaa'],
  ])('ignores %s', (_name, line) => {
    expect(scanLine(line, 'x')).toEqual([]);
  });
});
