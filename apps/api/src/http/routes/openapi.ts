import { Router, type Request, type Response } from 'express';

import { createOpenApiDocument } from '../../openapi/openapi.js';

export function createOpenApiRouter(): Router {
  const router = Router();
  const document = createOpenApiDocument();
  router.get('/openapi.json', (_req: Request, res: Response) => {
    res.json(document);
  });
  return router;
}
