// Copilot endpoints — docs/API.md §8. Ops only; the copilot never changes data.
import { Router } from 'express';
import { z } from 'zod';
import { IdParam } from '@de/shared';
import type { AppDeps } from '../../deps.ts';
import { parseBody, parseParams } from '../../lib/http.ts';
import { currentUser, requireAuth, requireRole } from '../auth/middleware.ts';
import { MAX_INPUT_CHARS } from './guard.ts';
import { createCopilotService } from './service.ts';

const ChatRequest = z.strictObject({
  conversationId: z.uuid().optional(),
  message: z.string().min(1).max(MAX_INPUT_CHARS),
});

export function copilotRoutes(deps: AppDeps): Router {
  const r = Router();
  const svc = createCopilotService(deps);
  const opsOnly = [requireAuth(deps), requireRole('ops')];

  r.post('/ops/copilot/chat', ...opsOnly, async (req, res) => {
    res.json(await svc.chat(currentUser(req).id, parseBody(ChatRequest, req)));
  });

  r.get('/ops/copilot/conversations/:id', ...opsOnly, async (req, res) => {
    res.json(await svc.conversation(currentUser(req).id, parseParams(IdParam, req).id));
  });

  r.post('/ops/copilot/explain-assignment/:id', ...opsOnly, async (req, res) => {
    res.json(await svc.explainAssignment(currentUser(req).id, parseParams(IdParam, req).id));
  });

  return r;
}
