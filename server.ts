import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import app from './src/server/app.ts';

const __filename = typeof import.meta?.url === 'string' ? fileURLToPath(import.meta.url) : process.cwd();
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

export { app };
export default app;

async function startServer() {
  const distPath = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distPath, 'index.html');
  const hasBuiltDist = fs.existsSync(distIndexPath);
  const isDevCli =
    process.env.npm_lifecycle_event === 'dev' ||
    process.argv.includes('--port') ||
    process.execArgv.some((arg) => arg.includes('tsx'));
  const isProductionEnv =
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.K_SERVICE) ||
    process.env.npm_lifecycle_event === 'start';
  const serveStaticDist = hasBuiltDist && isProductionEnv && !isDevCli;

  if (!serveStaticDist) {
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
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      if (!fs.existsSync(distIndexPath)) {
        return res.status(503).send('Application bundle not found. Run npm run build first.');
      }
      res.sendFile(distIndexPath);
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
