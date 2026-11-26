import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import app from './src/server/app.ts';

const __filename = typeof import.meta?.url === 'string' ? fileURLToPath(import.meta.url) : process.cwd();
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

export { app };
export default app;

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    let viteMiddleware: any = null;
    let viteInitError: any = null;

    const viteReadyPromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      viteMiddleware = vite.middlewares;
    })().catch((err) => {
      viteInitError = err;
      console.error('Failed to initialize Vite dev middleware:', err);
    });

    app.use(async (req, res, next) => {
      if (!viteMiddleware && !viteInitError) {
        await viteReadyPromise;
      }
      if (viteInitError) {
        return next(viteInitError);
      }
      if (viteMiddleware) {
        return viteMiddleware(req, res, next);
      }
      return next();
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  await new Promise<void>((resolve, reject) => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      console.log(`KYRON AI Server running on http://0.0.0.0:${PORT}`);
      resolve();
    });
    server.on('error', reject);
  });
}

const isServerlessRuntime = Boolean(
  process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.KYRON_NO_LISTEN === '1'
);
const entryArg = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isDirectServerRun =
  Boolean(entryArg) &&
  (entryArg === path.resolve(__filename) ||
    path.basename(entryArg).replace(/\.(ts|js|mjs|cjs)$/, '') === 'server');

if (!isServerlessRuntime && isDirectServerRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
