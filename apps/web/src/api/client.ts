import {
  createInboxResponseSchema,
  inboxSchema,
  listRequestsResponseSchema,
  capturedRequestDetailSchema,
  replayAttemptSchema,
  verifyResponseSchema,
  type CreateReplayRequest,
  type ListRequestsQuery,
  type VerifyRequest,
} from '@hookscope/shared';
const API_ROOT = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

interface Parser<T> {
  parse(input: unknown): T;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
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

  const response = await fetch(`${API_ROOT}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiError(
      response.status,
      body?.error?.code ?? 'REQUEST_FAILED',
      body?.error?.message ?? `Request failed with ${String(response.status)}.`,
    );
  }
  return schema.parse(await response.json());
}

export const api = {
  root: API_ROOT,
  createInbox(name?: string) {
    return request('/api/v1/inboxes', createInboxResponseSchema, {
      method: 'POST',
      body: JSON.stringify(name === undefined ? {} : { name }),
    });
  },
  inbox(id: string, token: string) {
    return request(`/api/v1/inboxes/${id}`, inboxSchema, undefined, token);
  },
  list(id: string, token: string, query: ListRequestsQuery) {
    const search = new URLSearchParams();
    search.set('limit', String(query.limit));
    if (query.cursor !== undefined) search.set('cursor', query.cursor);
    if (query.method !== undefined) search.set('method', query.method);
    if (query.path !== undefined) search.set('path', query.path);
    if (query.q !== undefined) search.set('q', query.q);
    return request(
      `/api/v1/inboxes/${id}/requests?${search}`,
      listRequestsResponseSchema,
      undefined,
      token,
    );
  },
  detail(id: string, token: string) {
    return request(`/api/v1/requests/${id}`, capturedRequestDetailSchema, undefined, token);
  },
  replay(id: string, token: string, input: CreateReplayRequest) {
    return request(
      `/api/v1/requests/${id}/replays`,
      replayAttemptSchema,
      { method: 'POST', body: JSON.stringify(input) },
      token,
    );
  },
  verify(id: string, token: string, input: VerifyRequest) {
    return request(
      `/api/v1/requests/${id}/verify`,
      verifyResponseSchema,
      { method: 'POST', body: JSON.stringify(input) },
      token,
    );
  },
};
