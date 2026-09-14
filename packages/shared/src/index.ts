/**
 * Browser-safe entry point: contracts, error taxonomy, cursors, and constants.
 *
 * Node-only code (the signature verifier, which needs `node:crypto`) is deliberately kept out of
 * this barrel and exported from `@hookscope/shared/signatures` instead, so bundling the dashboard
 * never pulls a Node built-in into the browser graph.
 */

export * from './constants.js';
export * from './errors.js';
export * from './cursor.js';
export * from './base64url.js';
export * from './backoff.js';
export * from './headerPolicy.js';
export * from './contracts/index.js';
