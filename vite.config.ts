import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import type {IncomingMessage, ServerResponse} from 'http';
import {defineConfig, type Plugin} from 'vite';

const FRAME_EXT_RE = /\.(png|webp|jpe?g)$/i;

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

const FRIENDLY_LABELS: Record<string, string> = {
  'iskool-prothom-ghonta': 'পড়লো প্রথম ঘণ্টা',
};

function formatFrameLabel(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '');
  if (FRIENDLY_LABELS[base]) {
    return FRIENDLY_LABELS[base];
  }
  return base
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function collectFrames(rootDir: string) {
  const dirs = [
    path.resolve(rootDir, 'frames'),
    path.resolve(rootDir, 'public', 'frames'),
  ];
  const seen = new Map<string, string>();

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const entries = fs.readdirSync(dir, {withFileTypes: true});
    for (const entry of entries) {
      if (!entry.isFile() || !FRAME_EXT_RE.test(entry.name)) continue;
      if (!seen.has(entry.name)) {
        seen.set(entry.name, path.join(dir, entry.name));
      }
    }
  }

  return Array.from(seen.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([filename, fullPath]) => ({
      id: filename,
      filename,
      label: formatFrameLabel(filename),
      url: `/frames/${encodeURIComponent(filename)}`,
      fullPath,
    }));
}

function framesManifestPlugin(): Plugin {
  const virtualModuleId = 'virtual:frames';
  const resolvedVirtualId = '\0' + virtualModuleId;
  let rootDir = process.cwd();

  const attachMiddleware = (
    middlewares: {
      use: (
        fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void,
      ) => void;
    },
  ) => {
    middlewares.use((req, res, next) => {
      const reqUrl = (req.url || '').split('?')[0];
      if (reqUrl === '/frames.json') {
        const list = collectFrames(rootDir).map((f) => f.filename);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(list));
        return;
      }
      if (reqUrl.startsWith('/frames/')) {
        const requested = decodeURIComponent(reqUrl.slice('/frames/'.length));
        const safeName = path.basename(requested);
        if (safeName && safeName === requested) {
          const match = collectFrames(rootDir).find((f) => f.filename === safeName);
          if (match && fs.existsSync(match.fullPath)) {
            const ext = path.extname(safeName).toLowerCase();
            res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
            res.setHeader('Cache-Control', 'no-cache');
            fs.createReadStream(match.fullPath).pipe(res);
            return;
          }
        }
      }
      next();
    });
  };

  return {
    name: 'frames-auto-discovery',
    configResolved(config) {
      rootDir = config.root;
    },
    resolveId(id) {
      if (id === virtualModuleId) return resolvedVirtualId;
    },
    load(id) {
      if (id === resolvedVirtualId) {
        const frames = collectFrames(rootDir).map(({id: fid, filename, label, url}) => ({
          id: fid,
          filename,
          label,
          url,
        }));
        return `export default ${JSON.stringify(frames)};`;
      }
    },
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
    closeBundle(error?: Error) {
      if (error) return;
      const distDir = path.resolve(rootDir, 'dist');
      if (!fs.existsSync(distDir)) return;
      const frames = collectFrames(rootDir);
      const distFramesDir = path.resolve(distDir, 'frames');
      fs.mkdirSync(distFramesDir, {recursive: true});
      for (const frame of frames) {
        fs.copyFileSync(frame.fullPath, path.join(distFramesDir, frame.filename));
      }
      fs.writeFileSync(
        path.resolve(distDir, 'frames.json'),
        JSON.stringify(frames.map((f) => f.filename), null, 2),
        'utf-8',
      );
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      framesManifestPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
