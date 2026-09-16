import {
  LIMITS,
  buildForwardHeaders,
  type CapturedRequestDetailDto,
  type ReportDeliveryRequest,
} from '@hookscope/shared';

export interface DeliveryInput {
  readonly sessionId: string;
  readonly request: CapturedRequestDetailDto;
  readonly target: string;
  readonly replayAttemptId?: string;
}

function targetUrl(base: string, request: CapturedRequestDetailDto): URL {
  const url = new URL(base);
  if (request.path !== '/') {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/${request.path.replace(/^\/+/, '')}`;
  }
  for (const [name, entry] of Object.entries(request.query)) {
    for (const value of Array.isArray(entry) ? entry : [entry])
      url.searchParams.append(name, value);
  }
  return url;
}

function bodyBytes(request: CapturedRequestDetailDto): Uint8Array | undefined {
  if (request.method === 'GET' || request.method === 'HEAD' || request.body.encoding === 'empty') {
    return undefined;
  }
  if (request.body.encoding === 'base64') return Buffer.from(request.body.base64, 'base64');
  return Buffer.from(request.body.text, 'utf8');
}

export async function deliver(input: DeliveryInput): Promise<ReportDeliveryRequest> {
  const startedAt = performance.now();
  const { headers } = buildForwardHeaders(input.request.headers, {
    overrides: {
      'x-hookscope-agent': input.sessionId,
      'x-hookscope-request-id': input.request.id,
    },
  });

  try {
    const body = bodyBytes(input.request);
    const response = await fetch(targetUrl(input.target, input.request), {
      method: input.request.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
    const responseBody = (await response.text()).slice(0, LIMITS.replayResponseBodyMaxChars);
    const durationMs = Math.round(performance.now() - startedAt);
    const shared = {
      sessionId: input.sessionId,
      requestId: input.request.id,
      ...(input.replayAttemptId !== undefined ? { replayAttemptId: input.replayAttemptId } : {}),
      responseCode: response.status,
      responseBody,
      durationMs,
    };

    return response.ok
      ? { status: 'SUCCEEDED', ...shared }
      : {
          status: 'FAILED',
          ...shared,
          failureKind: 'HTTP_ERROR',
          errorMessage: `Local target answered ${String(response.status)}.`,
        };
  } catch (error) {
    return {
      status: 'FAILED',
      sessionId: input.sessionId,
      requestId: input.request.id,
      ...(input.replayAttemptId !== undefined ? { replayAttemptId: input.replayAttemptId } : {}),
      failureKind: 'AGENT_ERROR',
      errorMessage: error instanceof Error ? error.message : String(error),
      durationMs: Math.round(performance.now() - startedAt),
    };
  }
}
