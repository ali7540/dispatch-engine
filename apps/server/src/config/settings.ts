// The ONLY place that reads environment variables (AGENTS.md rule 7).
// Every variable is validated with Zod; the app refuses to start with bad config.
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const csv = z.string().transform((v) =>
  v
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'silent']).default('info'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  API_PUBLIC_URL: z.url().default('http://localhost:3000'),
  CORS_ORIGINS: csv.default(['http://localhost:5173']),
  TRUST_PROXY: bool.default(false),

  DATABASE_URL: z.string().startsWith('postgres'),
  DATABASE_URL_MIGRATE: z.string().startsWith('postgres').optional(),
  DATABASE_URL_COPILOT_RO: z.string().startsWith('postgres').optional(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
  REDIS_URL: z.string().startsWith('redis'),

  JWT_SECRET: z.string().refine((s) => Buffer.byteLength(s, 'utf8') >= 32, 'JWT_SECRET must be at least 32 bytes'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  COOKIE_SECURE: bool.default(false),
  METRICS_TOKEN: z.string().min(8).optional(),

  CITY_BBOX: z
    .string()
    .default('77.45,12.85,77.75,13.10')
    .transform((v) => v.split(',').map(Number))
    .refine((a) => a.length === 4 && a.every(Number.isFinite), 'CITY_BBOX must be minLng,minLat,maxLng,maxLat'),
  DISPATCH_OFFER_TTL_SEC: z.coerce.number().int().min(3).max(120).default(20),
  SEED_PASSWORD: z.string().min(8).optional(),
  SIM_ENABLED: bool.default(false),

  // ML service (ADR-0008, ML_PIPELINE §6). Optional: without it dispatch uses the heuristic ETA.
  ML_SERVICE_URL: z.url().optional(),
  ML_SERVICE_TOKEN: z.string().min(8).optional(),
  ML_TIMEOUT_MS: z.coerce.number().int().min(10).max(5000).default(150), // ai-safety.md: 150 ms
  ML_ETA_ENABLED: bool.default(false), // 👤 only after the EVAL target is met

  // LLM ops copilot (LLM_COPILOT, ai-safety.md). Off until the human provides a key.
  DATABASE_URL_EVAL: z.string().startsWith('postgres').optional(),
  COPILOT_ENABLED: bool.default(false),
  LLM_BASE_URL: z.url().default('https://generativelanguage.googleapis.com/v1beta/openai/'),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000), // whole turn (ai-safety.md: 30 s)
  LLM_DAILY_TOKEN_BUDGET: z.coerce.number().int().min(0).default(500_000),
  COPILOT_USER_DAILY_REQUESTS: z.coerce.number().int().min(1).default(200),
  COPILOT_USER_PER_MIN: z.coerce.number().int().min(1).default(20),
});

export type Settings = Readonly<{
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  isTest: boolean;
  logLevel: string;
  port: number;
  apiPublicUrl: string;
  corsOrigins: string[];
  trustProxy: boolean;
  databaseUrl: string;
  databaseUrlMigrate: string;
  databaseUrlCopilotRo: string | undefined;
  dbPoolMax: number;
  redisUrl: string;
  jwtSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlDays: number;
  cookieSecure: boolean;
  metricsToken: string | undefined;
  cityBbox: { minLng: number; minLat: number; maxLng: number; maxLat: number };
  offerTtlSec: number;
  seedPassword: string | undefined;
  simEnabled: boolean;
  mlServiceUrl: string | undefined;
  mlServiceToken: string | undefined;
  mlTimeoutMs: number;
  mlEtaEnabled: boolean;
  databaseUrlEval: string | undefined;
  copilotEnabled: boolean;
  llmBaseUrl: string;
  llmApiKey: string | undefined;
  llmModel: string | undefined;
  llmTimeoutMs: number;
  llmDailyTokenBudget: number;
  copilotUserDailyRequests: number;
  copilotUserPerMin: number;
}>;

export class ConfigError extends Error {}

/** .env.example placeholders ("replace-…") and empty strings count as not set. */
const realValue = (v: string | undefined) => (v && v.trim() && !v.startsWith('replace') ? v.trim() : undefined);

/** Database name from a postgres URL, e.g. ".../dispatch_test" → "dispatch_test". */
export function dbNameFromUrl(url: string): string {
  return new URL(url).pathname.replace(/^\//, '');
}

/**
 * Parse and validate env. Pass an explicit object in tests; production code calls loadSettings().
 * Throws ConfigError with every problem listed.
 */
export function loadSettings(env: Record<string, string | undefined> = process.env): Settings {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ConfigError(`Invalid configuration: ${problems}`);
  }
  const e = parsed.data;

  // Safety guard (docs/TESTING.md §2): tests must never touch dev/prod data.
  if (e.NODE_ENV === 'test') {
    if (!dbNameFromUrl(e.DATABASE_URL).endsWith('_test')) {
      throw new ConfigError('Refusing to run tests against non-test resources: DATABASE_URL must end with _test');
    }
    if (!e.REDIS_URL.endsWith('/15')) {
      throw new ConfigError('Refusing to run tests against non-test resources: REDIS_URL must use db 15');
    }
  }
  if (e.NODE_ENV === 'production') {
    if (!e.METRICS_TOKEN) throw new ConfigError('METRICS_TOKEN is required in production');
    if (e.SIM_ENABLED) throw new ConfigError('SIM_ENABLED must be false in production');
    if (!e.COOKIE_SECURE) throw new ConfigError('COOKIE_SECURE must be true in production');
  }

  const [minLng, minLat, maxLng, maxLat] = e.CITY_BBOX as [number, number, number, number];
  return Object.freeze({
    nodeEnv: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    isTest: e.NODE_ENV === 'test',
    logLevel: e.LOG_LEVEL,
    port: e.PORT,
    apiPublicUrl: e.API_PUBLIC_URL,
    corsOrigins: e.CORS_ORIGINS,
    trustProxy: e.TRUST_PROXY,
    databaseUrl: e.DATABASE_URL,
    databaseUrlMigrate: e.DATABASE_URL_MIGRATE ?? e.DATABASE_URL,
    databaseUrlCopilotRo: e.DATABASE_URL_COPILOT_RO,
    dbPoolMax: e.DB_POOL_MAX,
    redisUrl: e.REDIS_URL,
    jwtSecret: e.JWT_SECRET,
    accessTokenTtlSec: e.ACCESS_TOKEN_TTL_SEC,
    refreshTokenTtlDays: e.REFRESH_TOKEN_TTL_DAYS,
    cookieSecure: e.COOKIE_SECURE,
    metricsToken: e.METRICS_TOKEN,
    cityBbox: { minLng, minLat, maxLng, maxLat },
    offerTtlSec: e.DISPATCH_OFFER_TTL_SEC,
    seedPassword: e.SEED_PASSWORD,
    simEnabled: e.SIM_ENABLED,
    mlServiceUrl: e.ML_SERVICE_URL,
    mlServiceToken: e.ML_SERVICE_TOKEN,
    mlTimeoutMs: e.ML_TIMEOUT_MS,
    mlEtaEnabled: e.ML_ETA_ENABLED,
    databaseUrlEval: e.DATABASE_URL_EVAL,
    copilotEnabled: e.COPILOT_ENABLED,
    llmBaseUrl: e.LLM_BASE_URL,
    llmApiKey: realValue(e.LLM_API_KEY),
    llmModel: realValue(e.LLM_MODEL),
    llmTimeoutMs: e.LLM_TIMEOUT_MS,
    llmDailyTokenBudget: e.LLM_DAILY_TOKEN_BUDGET,
    copilotUserDailyRequests: e.COPILOT_USER_DAILY_REQUESTS,
    copilotUserPerMin: e.COPILOT_USER_PER_MIN,
  });
}

/** Settings safe to log: secrets and passwords in URLs are masked. */
export function redacted(s: Settings): Record<string, unknown> {
  const maskUrl = (u: string | undefined) => (u ? u.replace(/\/\/([^:]+):[^@]+@/, '//$1:***@') : u);
  return {
    ...s,
    jwtSecret: '***',
    metricsToken: s.metricsToken ? '***' : undefined,
    seedPassword: s.seedPassword ? '***' : undefined,
    mlServiceToken: s.mlServiceToken ? '***' : undefined,
    llmApiKey: s.llmApiKey ? '***' : undefined,
    databaseUrlEval: maskUrl(s.databaseUrlEval),
    databaseUrl: maskUrl(s.databaseUrl),
    databaseUrlMigrate: maskUrl(s.databaseUrlMigrate),
    databaseUrlCopilotRo: maskUrl(s.databaseUrlCopilotRo),
  };
}
