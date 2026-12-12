import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

// The extension must run before the shared package creates any Zod schemas.
// A dynamic import guarantees that evaluation order under native ESM.
const {
  agentSessionSchema,
  agentStatusResponseSchema,
  captureAcknowledgementSchema,
  capturedRequestDetailSchema,
  createAgentSessionRequestSchema,
  createInboxRequestSchema,
  createInboxResponseSchema,
  createReplayRequestSchema,
  errorEnvelopeSchema,
  inboxSchema,
  listRequestsQuerySchema,
  listRequestsResponseSchema,
  replayAttemptSchema,
  reportDeliveryRequestSchema,
  reportDeliveryResponseSchema,
  verifyRequestSchema,
  verifyResponseSchema,
} = await import('@hookscope/shared');

const json = (schema: z.ZodType) => ({
  'application/json': { schema },
});

export function createOpenApiDocument(): unknown {
  const registry = new OpenAPIRegistry();
  registry.registerComponent('securitySchemes', 'bearerAuth', { type: 'http', scheme: 'bearer' });
  registry.registerComponent('securitySchemes', 'opsToken', { type: 'http', scheme: 'bearer' });

  // Keep schemas inline. Registering a named component calls `.openapi()` on the schema instance,
  // which is unsafe when another module loaded the shared Zod schemas before this adapter extended
  // Zod. Inline schemas remain generated from the same runtime contracts without import-order
  // coupling at application startup.
  const error = errorEnvelopeSchema;
  const responses = (status: string, description: string, schema: z.ZodType) => ({
    [status]: { description, content: json(schema) },
    '400': { description: 'Validation error', content: json(error) },
    '401': { description: 'Missing or invalid token', content: json(error) },
    '404': { description: 'Resource not found', content: json(error) },
    '429': { description: 'Rate limit exceeded', content: json(error) },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/v1/inboxes',
    summary: 'Create a disposable webhook inbox',
    request: { body: { content: json(createInboxRequestSchema), required: false } },
    responses: responses(
      '201',
      'Inbox created; the token is returned once',
      createInboxResponseSchema,
    ),
  });
  for (const method of ['get', 'delete'] as const) {
    registry.registerPath({
      method,
      path: '/api/v1/inboxes/{id}',
      summary: method === 'get' ? 'Read inbox metadata' : 'Delete an inbox',
      security: [{ bearerAuth: [] }],
      request: { params: z.object({ id: z.string() }) },
      responses:
        method === 'get'
          ? responses('200', 'Inbox metadata', inboxSchema)
          : {
              '204': { description: 'Inbox deleted' },
              '401': { description: 'Invalid token', content: json(error) },
            },
    });
  }
  registry.registerPath({
    method: 'get',
    path: '/api/v1/inboxes/{id}/requests',
    summary: 'List captured requests',
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ id: z.string() }), query: listRequestsQuerySchema },
    responses: responses('200', 'Newest-first request page', listRequestsResponseSchema),
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/inboxes/{id}/agent',
    summary: 'Read the agent currently connected to an inbox',
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: responses('200', 'The connected agent, or null', agentStatusResponseSchema),
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/inboxes/{id}/stream',
    summary: 'Stream captured-request summaries with SSE',
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      query: z.object({ lastEventId: z.string().optional() }),
    },
    responses: {
      '200': { description: 'text/event-stream' },
      '401': { description: 'Invalid token', content: json(error) },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/requests/{id}',
    summary: 'Read one captured request',
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: responses('200', 'Captured request detail', capturedRequestDetailSchema),
  });
  registry.registerPath({
    method: 'post',
    path: '/api/v1/requests/{id}/verify',
    summary: 'Verify a webhook signature over stored bytes',
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ id: z.string() }), body: { content: json(verifyRequestSchema) } },
    responses: responses('200', 'Verification result', verifyResponseSchema),
  });
  registry.registerPath({
    method: 'post',
    path: '/api/v1/requests/{id}/replays',
    summary: 'Replay a captured request directly or through an agent',
    security: [{ bearerAuth: [] }],
    request: {
      params: z.object({ id: z.string() }),
      body: { content: json(createReplayRequestSchema) },
    },
    responses: {
      ...responses('201', 'Direct replay attempt', replayAttemptSchema),
      '202': { description: 'Agent replay queued', content: json(replayAttemptSchema) },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/replays/{id}',
    summary: 'Read a replay outcome',
    security: [{ bearerAuth: [] }],
    request: { params: z.object({ id: z.string() }) },
    responses: responses('200', 'Replay attempt', replayAttemptSchema),
  });
  registry.registerPath({
    method: 'post',
    path: '/api/v1/agent/sessions',
    summary: 'Register a local delivery agent',
    security: [{ bearerAuth: [] }],
    request: { body: { content: json(createAgentSessionRequestSchema) } },
    responses: responses('201', 'Agent session', agentSessionSchema),
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/agent/stream',
    summary: 'Stream captures and replay requests to an agent',
    security: [{ bearerAuth: [] }],
    request: { query: z.object({ sessionId: z.string(), backfill: z.coerce.number().optional() }) },
    responses: {
      '200': { description: 'text/event-stream' },
      '401': { description: 'Invalid token', content: json(error) },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/v1/agent/deliveries',
    summary: 'Report an agent delivery outcome',
    security: [{ bearerAuth: [] }],
    request: { body: { content: json(reportDeliveryRequestSchema) } },
    responses: responses('200', 'Delivery recorded', reportDeliveryResponseSchema),
  });
  registry.registerPath({
    method: 'post',
    path: '/api/v1/ops/prune',
    summary: 'Remove expired inboxes',
    security: [{ opsToken: [] }],
    responses: responses(
      '200',
      'Prune result',
      z.object({ acquired: z.boolean(), deletedInboxes: z.number() }),
    ),
  });
  registry.registerPath({
    method: 'get',
    path: '/metrics',
    summary: 'Prometheus metrics',
    security: [{ opsToken: [] }],
    responses: {
      '200': { description: 'Prometheus text exposition' },
      '401': { description: 'Invalid token', content: json(error) },
    },
  });
  for (const path of ['/healthz', '/readyz'] as const) {
    registry.registerPath({
      method: 'get',
      path,
      summary: path === '/healthz' ? 'Liveness probe' : 'Readiness probe',
      responses: {
        '200': { description: 'Healthy' },
        '503': { description: 'Not ready', content: json(error) },
      },
    });
  }
  for (const method of ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const) {
    for (const withSuffix of [false, true]) {
      registry.registerPath({
        method,
        path: withSuffix ? '/i/{ingestKey}/{path}' : '/i/{ingestKey}',
        summary: 'Capture a webhook request',
        request: {
          params: withSuffix
            ? z.object({ ingestKey: z.string(), path: z.string() })
            : z.object({ ingestKey: z.string() }),
        },
        responses: responses('200', 'Webhook captured', captureAcknowledgementSchema),
      });
    }
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Hookscope API',
      version: '0.1.0',
      description: 'Capture, inspect, stream, verify, and replay webhooks.',
    },
    servers: [{ url: '/' }],
    tags: [{ name: 'Hookscope' }],
  });
}
