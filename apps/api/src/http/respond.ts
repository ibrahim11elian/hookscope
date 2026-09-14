import type { Response } from 'express';
import type { ZodType } from 'zod';

/**
 * Sends a JSON response after validating it against its contract schema.
 *
 * This is not belt-and-braces validation for its own sake. `parse` strips properties the schema does
 * not declare, which makes the response schema an allowlist: a database row handed to it cannot leak
 * a field nobody meant to publish — `tokenHash` being the obvious one. It also means the published
 * OpenAPI document and the actual responses cannot drift apart without a test failing.
 *
 * The cost is a schema parse per response on payloads that are already being serialised to JSON.
 */
export function sendJson(res: Response, status: number, schema: ZodType, value: unknown): void {
  res.status(status).json(schema.parse(value));
}
