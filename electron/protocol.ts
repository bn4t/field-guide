import { createHash } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

/**
 * The `app://field-guide/…` protocol that serves the Angular build. Written against the
 * web `Request`/`Response` globals only, so it is testable without Electron.
 */

export const APP_SCHEME = 'app';
export const APP_HOST = 'field-guide';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

export const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

export function mimeTypeFor(file: string): string {
  return MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Angular's critical-CSS inlining (beasties) emits
 * `<link rel="stylesheet" media="print" onload="this.media='all'">`. That one inline
 * handler is allowed by hash (`'unsafe-hashes'`), nothing else inline may run.
 */
export const STYLESHEET_ONLOAD_HANDLER = "this.media='all'";

export function cspHash(source: string): string {
  return `'sha256-${createHash('sha256').update(source, 'utf8').digest('base64')}'`;
}

export function buildContentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-hashes' ${cspHash(STYLESHEET_ONLOAD_HANDLER)}`,
    // Angular injects component styles as <style> elements at runtime.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}

export interface AppProtocolOptions {
  /** Absolute path of the Angular build (`dist/field-guide/browser`). */
  root: string;
  csp?: string;
}

export function createAppRequestHandler(options: AppProtocolOptions): (request: Request) => Promise<Response> {
  const root = path.resolve(options.root);
  const indexFile = path.join(root, 'index.html');
  const csp = options.csp ?? buildContentSecurityPolicy();

  return async (request) => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return plain(400, 'Bad request');
    }
    if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return plain(404, 'Not found');
    if (request.method !== 'GET' && request.method !== 'HEAD') return plain(405, 'Method not allowed');

    let relative: string;
    try {
      relative = decodeURIComponent(url.pathname);
    } catch {
      return plain(400, 'Bad request');
    }
    if (relative.includes('\0')) return plain(400, 'Bad request');

    // posix.normalize on an absolute path cannot climb above "/", so the result stays in root.
    const normalized = path.posix.normalize('/' + relative.replace(/\\/g, '/'));
    let file = path.join(root, ...normalized.split('/').filter(Boolean));
    if (file !== root && !file.startsWith(root + path.sep)) return plain(403, 'Forbidden');

    if (!(await isFile(file))) {
      const accept = request.headers.get('accept') ?? '';
      const looksLikeRoute = path.posix.extname(normalized) === '' || accept.includes('text/html');
      if (!looksLikeRoute) return plain(404, 'Not found');
      file = indexFile; // SPA fallback: Angular's router handles the path
    }

    const contentType = mimeTypeFor(file);
    const headers = new Headers({
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    if (contentType.startsWith('text/html')) {
      headers.set('Content-Security-Policy', csp);
      headers.set('Cache-Control', 'no-cache');
    }

    let body: Uint8Array<ArrayBuffer> | null = null;
    try {
      if (request.method === 'GET') {
        const bytes = await fsp.readFile(file);
        body = new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
      }
    } catch {
      return plain(404, 'Not found');
    }
    return new Response(body, { status: 200, headers });
  };
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fsp.stat(file)).isFile();
  } catch {
    return false;
  }
}

function plain(status: number, text: string): Response {
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
  });
}
