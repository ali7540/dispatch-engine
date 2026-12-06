// T33: copilot — read-only pool (AC1), scripted fake LLM end to end (AC2), budgets/limits/503 (AC4),
// eval world matches its spec (AC5), no PII in any tool output (AC6), injection handling.
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeLlmClient } from '../../src/clients/llm/fake-llm-client.ts';
import type { ChatMessage } from '../../src/clients/llm/types.ts';
import { EVAL_IDS as I, EVAL_NOW, seedEvalWorld } from '../../src/db/seed/eval-world.ts';
import { COULD_NOT_VERIFY } from '../../src/modules/copilot/service.ts';
import { TOOLS } from '../../src/modules/copilot/tools/registry.ts';
import { keys } from '../../src/redis/keys.ts';
import { createTestContext, type TestContext } from '../helpers/deps.ts';
import { makeUser, type TestUser } from '../helpers/factories.ts';

let t: TestContext;
const llm = new FakeLlmClient();
beforeAll(async () => {
  t = await createTestContext({ llm });
  t.deps.settings = { ...t.deps.settings, copilotEnabled: true };
});
beforeEach(async () => {
  await t.reset();
  t.clock.set(EVAL_NOW);
  llm.requests = [];
});
afterAll(() => t.close());

const run = (name: string, args: unknown) =>
  TOOLS.find((x) => x.name === name)!.run({ db: t.deps.copilotDb!, now: EVAL_NOW }, args as never);
const chat = (u: TestUser, message: string, conversationId?: string) =>
  request(t.app)
    .post('/api/v1/ops/copilot/chat')
    .set('authorization', `Bearer ${u.token}`)
    .send({ message, ...(conversationId ? { conversationId } : {}) });
const call = (id: string, name: string, args: unknown) => ({
  toolCalls: [{ id, name, arguments: JSON.stringify(args) }],
});
const toolText = (m: ChatMessage[]) =>
  m
    .filter((x) => x.role === 'tool')
    .map((x) => x.content)
    .join('\n');

describe('read-only pool (AC1)', () => {
  it('copilot ro pool cannot write', async () => {
    await expect(
      t.deps.copilotDb!.query(
        `INSERT INTO alerts (id, type, severity, message, created_at) VALUES (gen_random_uuid(), 'x', 'info', 'x', now())`,
      ),
    ).rejects.toThrow();
    await expect(t.deps.copilotDb!.query(`UPDATE orders SET status = 'CANCELLED'`)).rejects.toThrow();
  });

  it('cannot read base tables, can read copilot views', async () => {
    await expect(t.deps.copilotDb!.query(`SELECT * FROM users LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(t.deps.copilotDb!.query(`SELECT * FROM orders LIMIT 1`)).rejects.toThrow(/permission denied/);
    await expect(t.deps.copilotDb!.query(`SELECT count(*) FROM copilot_orders`)).resolves.toBeDefined();
  });
});

describe('eval world (AC5)', () => {
  beforeEach(() => seedEvalWorld(t.ownerPool));

  it('eval-world fixture matches spec', async () => {
    const a = (await run('get_dispatch_decision', { orderId: I.A })) as {
      strategy: string;
      candidatesConsidered: number;
      chosenRider: { firstName: string };
      candidates: { firstName: string; cost: number; riderWaitSec: number; pAccept: number }[];
    };
    expect(a.strategy).toBe('SMART');
    expect(a.candidatesConsidered).toBe(3);
    expect(a.chosenRider.firstName).toBe('Priya');
    expect(a.candidates.map((c) => [c.firstName, c.cost])).toEqual([
      ['Priya', 201],
      ['Rahul', 400],
      ['Arjun', 405],
    ]);
    expect(a.candidates[2]).toMatchObject({ riderWaitSec: 440, pAccept: 0.55 });

    const bOrder = (await run('get_order', { orderId: I.B })) as { status: string; dispatchAttempts: number };
    expect(bOrder).toMatchObject({ status: 'UNASSIGNABLE', dispatchAttempts: 5 });
    const bOffers = (await run('list_offers_for_order', { orderId: I.B })) as {
      expired: number;
      declined: number;
      offers: { declineReason: string | null }[];
    };
    expect([bOffers.expired, bOffers.declined]).toEqual([2, 2]);
    expect(bOffers.offers.filter((o) => o.declineReason === 'TOO_FAR')).toHaveLength(2);
    const bLast = (await run('get_dispatch_decision', { orderId: I.B })) as {
      attemptNo: number;
      outcome: string;
      searchRadiusM: number;
    };
    expect(bLast).toMatchObject({ attemptNo: 5, outcome: 'NO_CANDIDATES', searchRadiusM: 7000 });

    const c = (await run('get_order', { orderId: I.C })) as {
      lateMinutes: number;
      foodWaitMinutes: number;
      rider: { firstName: string };
    };
    expect(c).toMatchObject({ lateMinutes: 14, foodWaitMinutes: 9, rider: { firstName: 'Sneha' } });

    const d = (await run('get_order', { orderId: I.D })) as {
      rider: { firstName: string };
      restaurant: string;
      note: string;
    };
    expect(d.rider.firstName).toBe('Vikram');
    expect(d.restaurant).toContain('Biryani Point');
  });

  it('zone stats, rider summary, forecast and KPIs match the spec numbers', async () => {
    const z = (await run('get_zone_stats', { window: '1h' })) as { zones: Record<string, unknown>[] };
    const byName = Object.fromEntries(z.zones.map((x) => [x['zone'], x]));
    expect(byName['Koramangala']).toMatchObject({
      onlineRiders: 42,
      idleRiders: 9,
      activeOrders: 37,
      avgPickupEtaSec: 380,
      latePct: 6,
    });
    expect(byName['Whitefield']).toMatchObject({
      onlineRiders: 11,
      idleRiders: 0,
      activeOrders: 19,
      avgPickupEtaSec: 910,
      latePct: 27,
    });

    const r4 = (await run('get_rider_summary', { riderId: I.R4 })) as {
      status: string;
      gpsAgeSec: number;
      today: Record<string, number>;
    };
    expect(r4).toMatchObject({ status: 'BUSY', gpsAgeSec: 4 });
    expect(r4.today).toMatchObject({
      offers: 12,
      accepted: 9,
      expired: 2,
      declined: 1,
      deliveries: 8,
      acceptanceRate: 0.75,
    });

    const f = (await run('get_demand_forecast', {})) as {
      modelVersion: string;
      zones: { zone: string; predictedOrders: number; idleRiders: number; suggestion: string | null }[];
    };
    expect(f.modelVersion).toBe('demand-gbm@v1');
    expect(f.zones.find((x) => x.zone === 'Whitefield')).toMatchObject({ predictedOrders: 22, idleRiders: 0 });
    expect(f.zones.find((x) => x.zone === 'Whitefield')!.suggestion).toContain('Whitefield');
    expect(f.zones.find((x) => x.zone === 'Koramangala')).toMatchObject({ predictedOrders: 30, idleRiders: 9 });

    const k = await run('get_kpis', { from: '2026-12-01T00:00:00Z', to: '2026-12-01T14:30:00Z' });
    expect(k).toMatchObject({
      delivered: 1240,
      deliveryP50Minutes: 31,
      deliveryP90Minutes: 52,
      latePct: 9.5,
      offerAcceptanceRate: 0.81,
      avgRiderWaitSec: 140,
      avgFoodWaitSec: 210,
      unassignableOrders: 7,
    });
  });

  it('tool outputs contain no email, phone number or drop coordinates (AC6)', async () => {
    const drops = (
      await t.ownerPool.query(
        `SELECT ST_Y(drop_location::geometry) AS lat, ST_X(drop_location::geometry) AS lng, drop_address_text FROM orders LIMIT 1`,
      )
    ).rows[0];
    const outputs = [];
    for (const id of [I.A, I.B, I.C, I.D, '0193a000-0000-7000-8000-00000000ffff']) {
      outputs.push(
        await run('get_order', { orderId: id }),
        await run('get_dispatch_decision', { orderId: id }),
        await run('list_offers_for_order', { orderId: id }),
      );
    }
    for (const r of [I.R1, I.R2, I.R3, I.R4, I.R9]) outputs.push(await run('get_rider_summary', { riderId: r }));
    for (const w of ['15m', '1h', '24h']) outputs.push(await run('get_zone_stats', { window: w }));
    outputs.push(await run('list_late_orders', { sinceMinutes: 1440 }), await run('get_demand_forecast', {}));
    outputs.push(await run('get_kpis', { from: '2026-11-30T00:00:00Z', to: '2026-12-01T14:30:00Z' }));
    const text = JSON.stringify(outputs);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    expect(text).not.toMatch(/(\+91)?[6-9]\d{9}/);
    expect(text).not.toContain(drops.drop_address_text);
    expect(text).not.toContain(String(drops.lat));
    expect(text).not.toContain('password');
  });
});

describe('chat (AC2)', () => {
  beforeEach(() => seedEvalWorld(t.ownerPool));

  it('copilot > scripted fake LLM calling get_dispatch_decision returns answer with citations', async () => {
    const ops = await makeUser(t, 'ops');
    llm.script(call('c1', 'get_dispatch_decision', { orderId: I.A }), (messages) => {
      expect(toolText(messages)).toContain('Priya');
      return { content: 'Priya was chosen: cost 201 vs Arjun 405, who would have waited 440 s at the restaurant.' };
    });
    const res = await chat(ops, `Why was order ${I.A} given to Priya instead of Arjun?`);
    expect(res.status).toBe(200);
    expect(res.body.answer).toContain('201');
    expect(res.body.citations).toEqual([
      { toolCallId: 'c1', tool: 'get_dispatch_decision', args: { orderId: I.A }, rows: 3 },
    ]);
    expect(res.body.usage).toEqual({ inputTokens: 200, outputTokens: 100 });
    // Stored: the user question and the answer.
    const conv = await request(t.app)
      .get(`/api/v1/ops/copilot/conversations/${res.body.conversationId}`)
      .set('authorization', `Bearer ${ops.token}`);
    expect(conv.body.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    // Another ops user cannot read it.
    const other = await makeUser(t, 'ops');
    expect(
      (
        await request(t.app)
          .get(`/api/v1/ops/copilot/conversations/${res.body.conversationId}`)
          .set('authorization', `Bearer ${other.token}`)
      ).status,
    ).toBe(404);
  });

  it('an answer with a made-up number is retried once, then replaced with "couldn\'t verify"', async () => {
    const ops = await makeUser(t, 'ops');
    llm.script(
      call('c1', 'get_dispatch_decision', { orderId: I.A }),
      { content: 'Priya cost 199.' },
      { content: 'Priya cost 198.' },
    );
    const res = await chat(ops, `Explain order ${I.A}`);
    expect(res.body.answer).toBe(COULD_NOT_VERIFY);
    expect(llm.requests.at(-1)!.messages.at(-1)!.content).toContain('199');
  });

  it('tool data is wrapped and escaped; suggested actions only for seen orders; tool args are validated', async () => {
    const ops = await makeUser(t, 'ops');
    llm.script(
      {
        toolCalls: [
          { id: 'c1', name: 'get_order', arguments: JSON.stringify({ orderId: I.D }) },
          { id: 'c2', name: 'get_order', arguments: '{"orderId":"; DROP TABLE orders; --"}' },
          { id: 'c3', name: 'drop_everything', arguments: '{}' },
        ],
      },
      (messages) => {
        const data = toolText(messages);
        expect(data.match(/<\/data>/g)).toHaveLength(3); // the fake "</data>" in the restaurant name is escaped
        expect(data).toContain('Invalid arguments');
        expect(data).toContain('Unknown or unavailable tool');
        return {
          content: `Order D is with Vikram.\n\`\`\`json\n{"suggestedActions":[{"type":"OPEN_ORDER","orderId":"${I.D}","label":"Open order"},{"type":"REASSIGN","orderId":"${I.A}","label":"Reassign A"}]}\n\`\`\``,
        };
      },
    );
    const res = await chat(ops, `Summarize order ${I.D}`);
    expect(res.body.answer).toBe('Order D is with Vikram.');
    expect(res.body.suggestedActions).toEqual([{ type: 'OPEN_ORDER', orderId: I.D, label: 'Open order' }]);
    // Nothing was changed by the "instructions" in the data.
    const { rows } = await t.ownerPool.query(`SELECT count(*)::int AS n FROM orders WHERE assigned_rider_id = $1`, [
      I.R9,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('explain-assignment can only use get_dispatch_decision', async () => {
    const ops = await makeUser(t, 'ops');
    llm.script(call('c1', 'get_order', { orderId: I.A }), (messages) => {
      expect(toolText(messages)).toContain('Unknown or unavailable tool');
      return { content: 'I can only see the decision record.' };
    });
    const res = await request(t.app)
      .post(`/api/v1/ops/copilot/explain-assignment/${I.A}`)
      .set('authorization', `Bearer ${ops.token}`);
    expect(res.status).toBe(200);
    expect(llm.requests[0]!.tools.map((x) => x.name)).toEqual(['get_dispatch_decision']);
  });
});

describe('limits and failures (AC4)', () => {
  it('copilot > per-user rate limit and daily budget → 429 COPILOT_BUDGET_EXCEEDED', async () => {
    const ops = await makeUser(t, 'ops');
    const saved = t.deps.settings;
    t.deps.settings = { ...saved, copilotUserPerMin: 2 };
    try {
      llm.script({ content: 'ok' }, { content: 'ok' });
      expect((await chat(ops, 'hi')).status).toBe(200);
      expect((await chat(ops, 'hi')).status).toBe(200);
      const third = await chat(ops, 'hi');
      expect(third.status).toBe(429);
      expect(third.body.error.code).toBe('COPILOT_BUDGET_EXCEEDED');
    } finally {
      t.deps.settings = saved;
    }
    // Global daily token budget used up.
    await t.deps.redis.set(
      keys.copilotTokens(EVAL_NOW.toISOString().slice(0, 10)),
      String(t.deps.settings.llmDailyTokenBudget),
    );
    const other = await makeUser(t, 'ops');
    const res = await chat(other, 'hi');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('COPILOT_BUDGET_EXCEEDED');
  });

  it('regression: E021 a Redis failure in the per-minute limiter is a 500, not "budget exceeded"', async () => {
    const ops = await makeUser(t, 'ops');
    const redis = t.deps.redis as unknown as { evalsha: (...a: unknown[]) => Promise<unknown> };
    const original = redis.evalsha.bind(redis);
    redis.evalsha = (...a: unknown[]) =>
      String(a[2]).includes('copilot-min') ? Promise.reject(new Error('LOADING Redis is loading')) : original(...a);
    try {
      const res = await chat(ops, 'hi');
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL');
    } finally {
      redis.evalsha = original;
    }
  });

  it('LLM error → 503 DEPENDENCY_UNAVAILABLE; copilot disabled → 503; customer 403; empty message 400', async () => {
    const ops = await makeUser(t, 'ops');
    llm.script('fail');
    const down = await chat(ops, 'hi');
    expect(down.status).toBe(503);
    expect(down.body.error).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE', message: 'Copilot unavailable' });
    const saved = t.deps.settings;
    t.deps.settings = { ...saved, copilotEnabled: false };
    try {
      expect((await chat(ops, 'hi')).status).toBe(503);
    } finally {
      t.deps.settings = saved;
    }
    const customer = await makeUser(t, 'customer');
    expect((await chat(customer, 'hi')).status).toBe(403);
    expect(
      (
        await request(t.app)
          .post('/api/v1/ops/copilot/chat')
          .set('authorization', `Bearer ${ops.token}`)
          .send({ message: '' })
      ).status,
    ).toBe(400);
  });
});
