import type { IncomingMessage, ServerResponse } from 'http';
import app from '../src/server/app.ts';

export const config = {
  maxDuration: 60,
};

const INDEX_OR_ROOT_PATHS = new Set([
  '',
  '/',
  '/index',
  '/index.ts',
  '/index.js',
  '/api',
  '/api/',
  '/api/index',
  '/api/index.ts',
  '/api/index.js',
]);

export default function handler(
  req: IncomingMessage & { url?: string; body?: any; rawBody?: string; _body?: boolean },
  res: ServerResponse
) {
  const rawUrl = req.url || '/';
  const qIdx = rawUrl.indexOf('?');
  const pathname = (qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl).replace(/\/{2,}/g, '/');
  const search = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';
  const params = new URLSearchParams(search);
  const forwardedPath = params.get('__path');

  if (forwardedPath !== null) {
    params.delete('__path');
  }

  const remaining = params.toString();
  const qs = remaining ? `?${remaining}` : '';

  if (forwardedPath !== null) {
    const cleanSubpath = forwardedPath.replace(/^\/+/, '');
    if (INDEX_OR_ROOT_PATHS.has(pathname) || !pathname.startsWith('/api/')) {
      req.url = cleanSubpath ? `/api/${cleanSubpath}${qs}` : `/api/status${qs}`;
    } else {
      req.url = `${pathname}${qs}`;
    }
  } else if (INDEX_OR_ROOT_PATHS.has(pathname)) {
    req.url = `/api/status${qs}`;
  } else {
    req.url = `${pathname.startsWith('/api/') ? pathname : `/api/${pathname.replace(/^\/+/, '')}`}${qs}`;
  }

  // Only skip Express body-parser if runtime already materialized a concrete req.body value
  // (do not invoke a lazy req.body getter so express.json verify can capture req.rawBody for webhooks)
  const bodyDescriptor = Object.getOwnPropertyDescriptor(req, 'body');
  if (bodyDescriptor && !bodyDescriptor.get && bodyDescriptor.value !== undefined && !req._body) {
    if (typeof bodyDescriptor.value === 'string' && !req.rawBody) {
      req.rawBody = bodyDescriptor.value;
    } else if (Buffer.isBuffer(bodyDescriptor.value) && !req.rawBody) {
      req.rawBody = bodyDescriptor.value.toString('utf8');
    }
    req._body = true;
  }

  return app(req as any, res as any);
}
