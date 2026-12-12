import {
  API_BASE_PATH,
  agentStatusResponseSchema,
  createInboxResponseSchema,
} from '@hookscope/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createTestHarness, type TestHarness } from './helpers/testApp.js';

let harness: TestHarness;
const createdIds: string[] = [];

async function createInbox(): Promise<{ id: string; token: string }> {
  const response = await request(harness.app).post(`${API_BASE_PATH}/inboxes`).send({});
  expect(response.status).toBe(201);
  const parsed = createInboxResponseSchema.parse(response.body);
  createdIds.push(parsed.inbox.id);
  return { id: parsed.inbox.id, token: parsed.token };
}

function agentStatus(inboxId: string, token: string) {
  return request(harness.app)
    .get(`${API_BASE_PATH}/inboxes/${inboxId}/agent`)
    .set('authorization', `Bearer ${token}`);
}

beforeAll(() => {
  harness = createTestHarness();
});

afterEach(async () => {
  if (createdIds.length > 0) {
    await harness.prisma.inbox.deleteMany({ where: { id: { in: createdIds.splice(0) } } });
  }
});

afterAll(async () => {
  await harness.dispose();
});

describe('GET /inboxes/:id/agent', () => {
  it('reports no agent for a new inbox', async () => {
    const inbox = await createInbox();

    const response = await agentStatus(inbox.id, inbox.token);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(agentStatusResponseSchema.parse(response.body)).toEqual({ agent: null });
  });

  it('reports the registered agent with its label and target', async () => {
    const inbox = await createInbox();
    const registered = await request(harness.app)
      .post(`${API_BASE_PATH}/agent/sessions`)
      .set('authorization', `Bearer ${inbox.token}`)
      .send({ inboxId: inbox.id, target: 'http://localhost:3000/webhooks', label: 'laptop' });
    expect(registered.status).toBe(201);

    const response = await agentStatus(inbox.id, inbox.token);

    expect(response.status).toBe(200);
    const { agent } = agentStatusResponseSchema.parse(response.body);
    expect(agent).toMatchObject({
      inboxId: inbox.id,
      label: 'laptop',
      target: 'http://localhost:3000/webhooks',
    });
  });

  it('stops reporting an agent whose heartbeat has gone stale', async () => {
    const inbox = await createInbox();
    await request(harness.app)
      .post(`${API_BASE_PATH}/agent/sessions`)
      .set('authorization', `Bearer ${inbox.token}`)
      .send({ inboxId: inbox.id, target: 'http://localhost:3000/webhooks' });
    await harness.prisma.agentSession.updateMany({
      where: { inboxId: inbox.id },
      data: { lastSeenAt: new Date(Date.now() - 10 * 60 * 1000) },
    });

    const response = await agentStatus(inbox.id, inbox.token);

    expect(agentStatusResponseSchema.parse(response.body)).toEqual({ agent: null });
  });

  it('refuses a wrong token', async () => {
    const inbox = await createInbox();
    const other = await createInbox();

    const response = await agentStatus(inbox.id, other.token);

    expect(response.status).toBe(401);
  });
});
