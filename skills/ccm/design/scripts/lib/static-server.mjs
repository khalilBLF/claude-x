import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, dirname, extname, relative, sep, basename } from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

function isInside(root, candidate) {
  const rel = relative(root, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep));
}

/**
 * Serve only files beneath the selected HTML file's real parent directory.
 * The server binds to loopback and rejects traversal, malformed encoding,
 * non-GET/HEAD methods, and symlinks resolving outside the root.
 */
export async function startStaticServer(fileTarget) {
  const absoluteFile = await realpath(resolve(fileTarget));
  const fileInfo = await stat(absoluteFile);
  if (!fileInfo.isFile()) throw new Error(`Target is not a file: ${absoluteFile}`);
  const root = await realpath(dirname(absoluteFile));
  const defaultFile = basename(absoluteFile);

  const server = createServer(async (request, response) => {
    const method = request.method ?? 'GET';
    if (!['GET', 'HEAD'].includes(method)) {
      response.writeHead(405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    try {
      const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      let decodedPath;
      try { decodedPath = decodeURIComponent(pathname); }
      catch {
        response.writeHead(400, { 'Cache-Control': 'no-store' });
        response.end('Bad path encoding');
        return;
      }

      const requestedPath = decodedPath === '/' ? `/${defaultFile}` : decodedPath;
      const candidate = resolve(root, `.${requestedPath}`);
      if (!isInside(root, candidate)) {
        response.writeHead(403, { 'Cache-Control': 'no-store' });
        response.end('Forbidden');
        return;
      }

      let actual = await realpath(candidate);
      if (!isInside(root, actual)) {
        response.writeHead(403, { 'Cache-Control': 'no-store' });
        response.end('Forbidden');
        return;
      }

      let info = await stat(actual);
      if (info.isDirectory()) { // built sites link to /about/ meaning /about/index.html
        actual = await realpath(resolve(actual, 'index.html'));
        if (!isInside(root, actual)) { response.writeHead(403, { 'Cache-Control': 'no-store' }); response.end('Forbidden'); return; }
        info = await stat(actual);
      }
      if (!info.isFile()) {
        response.writeHead(404, { 'Cache-Control': 'no-store' });
        response.end('Not found');
        return;
      }

      const body = method === 'HEAD' ? null : await readFile(actual);
      response.writeHead(200, {
        'Content-Type': MIME_TYPES[extname(actual).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': info.size,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404, { 'Cache-Control': 'no-store' });
      response.end('Not found');
    }
  });

  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolvePromise();
    });
  });

  const url = `http://127.0.0.1:${server.address().port}/${encodeURIComponent(defaultFile)}`;
  let closed = false;
  return {
    url,
    root,
    async close() {
      if (closed) return;
      closed = true;
      server.closeAllConnections?.(); // keep-alive sockets from the browser would otherwise hold close() open
      await new Promise((resolvePromise, reject) => server.close(error => error ? reject(error) : resolvePromise()));
    },
  };
}
