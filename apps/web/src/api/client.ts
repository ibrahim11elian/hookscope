import {
  agentStatusResponseSchema,
  createInboxResponseSchema,
  errorEnvelopeSchema,
  inboxSchema,
  listRequestsResponseSchema,
  capturedRequestDetailSchema,
  replayAttemptSchema,
  verifyResponseSchema,
  type CreateReplayRequest,
  type ErrorDetail,
  type ListRequestsQuery,
  type VerifyRequest,
} from '@hookscope/shared';

const API_ROOT = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

interface Parser<T> {
  parse(input: unknown): T;
}

/** `status` 0 with code `NETWORK` means the API could not be reached at all. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: readonly ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

async function errorFrom(response: Response): Promise<ApiError> {
  const parsed = errorEnvelopeSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    return new ApiError(
      response.status,
      'REQUEST_FAILED',
      `The API answered with HTTP ${String(response.status)}.`,
    );
  }
  const { code, message, details } = parsed.data.error;
  const normalized = (details ?? []).map((detail): ErrorDetail =>
    detail.path === undefined
      ? { message: detail.message }
      : { path: detail.path, message: detail.message },
  );
  return new ApiError(response.status, code, message, normalized);
}

async function request<T>(
  path: string,
  schema: Parser<T>,
  init?: RequestInit,
  token?: string,
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined) headers.set('content-type', 'application/json');
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, { ...init, headers });
  } catch (error) {
    if (init?.signal?.aborted === true) throw error;
    throw new ApiError(
      0,
      'NETWORK',
      navigator.onLine
        ? 'The Hookscope API could not be reached.'
        : 'This browser is offline, so the Hookscope API could not be reached.',
    );
  }
  if (!response.ok) throw await errorFrom(response);
  return schema.parse(await response.json());
}

const segment = encodeURIComponent;

export const api = {
  root: API_ROOT,
  createInbox(name?: string) {
    return request('/api/v1/inboxes', createInboxResponseSchema, {
      method: 'POST',
      body: JSON.stringify(name === undefined ? {} : { name }),
    });
  },
  inbox(id: string, token: string) {
    return request(`/api/v1/inboxes/${segment(id)}`, inboxSchema, undefined, token);
  },
  list(id: string, token: string, query: ListRequestsQuery, signal?: AbortSignal) {
    const search = new URLSearchParams();
    search.set('limit', String(query.limit));
    if (query.cursor !== undefined) search.set('cursor', query.cursor);
    if (query.method !== undefined) search.set('method', query.method);
    if (query.path !== undefined) search.set('path', query.path);
    if (query.q !== undefined) search.set('q', query.q);
    return request(
      `/api/v1/inboxes/${segment(id)}/requests?${search}`,
      listRequestsResponseSchema,
      signal === undefined ? undefined : { signal },
      token,
    );
  },
  detail(id: string, token: string) {
    return request(
      `/api/v1/requests/${segment(id)}`,
      capturedRequestDetailSchema,
      undefined,
      token,
    );
  },
  replay(id: string, token: string, input: CreateReplayRequest) {
    return request(
      `/api/v1/requests/${segment(id)}/replays`,
      replayAttemptSchema,
      { method: 'POST', body: JSON.stringify(input) },
      token,
    );
  },
  agent(inboxId: string, token: string) {
    return request(
      `/api/v1/inboxes/${segment(inboxId)}/agent`,
      agentStatusResponseSchema,
      undefined,
      token,
    );
  },
  replayAttempt(id: string, token: string) {
    return request(`/api/v1/replays/${segment(id)}`, replayAttemptSchema, undefined, token);
  },
  verify(id: string, token: string, input: VerifyRequest) {
    return request(
      `/api/v1/requests/${segment(id)}/verify`,
      verifyResponseSchema,
      { method: 'POST', body: JSON.stringify(input) },
      token,
    );
  },
};
