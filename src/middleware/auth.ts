

import { Request, Response, NextFunction } from 'express';

const SECRET  = process.env.API_SECRET_KEY ?? '';
const IS_DEV  = process.env.NODE_ENV === 'development';

export function requireApiKey(req: Request, res: Response, next: NextFunction): void {
  // Health check bypass
  if (req.path === '/health') {
    next();
    return;
  }

  // Dev mode mein auth skip karo (local testing ke liye)
  if (IS_DEV && !SECRET) {
    console.warn('[Auth] DEV MODE: Auth skipped — set API_SECRET_KEY to enable');
    next();
    return;
  }

  if (!SECRET) {
    console.warn('[Auth] WARNING: API_SECRET_KEY not set in .env — all requests allowed');
    next();
    return;
  }

  const key = req.headers['x-api-key'] as string | undefined;

  if (!key || key !== SECRET) {
    res.status(401).json({
      error:   'Unauthorized',
      message: 'Invalid or missing x-api-key header',
      hint:    `Send header: x-api-key: ${SECRET.slice(0, 8)}...`,
    });
    return;
  }

  next();
}