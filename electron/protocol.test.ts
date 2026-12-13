import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildContentSecurityPolicy, createAppRequestHandler } from './protocol';

let parent: string;
let root: string;
let handler: (request: Request) => Promise<Response>;

beforeAll(() => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-protocol-'));
  root = path.join(parent, 'browser');
  const files: Record<string, string> = {
    'index.html': '<!doctype html><base href="/"><title>Field Guide</title>',
    'main-ABC123.js': 'console.log(1)',
    'styles-XYZ.css': 'body{}',
    'manifest.webmanifest': '{}',
    'fonts/source-sans-3-400.ttf': 'ttf',
    'icons/logo.svg': '<svg/>',
    'art/bard.jpg': 'jpg',
    'art/map.webp': 'webp',
    'icons/icon-72x72.png': 'png',
  };
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  fs.writeFileSync(path.join(parent, 'secret.txt'), 'outside the root');
  handler = createAppRequestHandler({ root });
});

afterAll(() => fs.rmSync(parent, { recursive: true, force: true }));

const get = (p: string, init?: RequestInit) => handler(new Request(`app://field-guide${p}`, init));

describe('app:// protocol', () => {
  it.each([
    ['/main-ABC123.js', 'text/javascript; charset=utf-8'],
    ['/styles-XYZ.css', 'text/css; charset=utf-8'],
    ['/manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['/fonts/source-sans-3-400.ttf', 'font/ttf'],
    ['/icons/logo.svg', 'image/svg+xml'],
    ['/art/bard.jpg', 'image/jpeg'],
    ['/art/map.webp', 'image/webp'],
    ['/icons/icon-72x72.png', 'image/png'],
  ])('serves %s as %s', async (p, type) => {
    const res = await get(p);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(type);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('serves index.html with the CSP for the root and for client routes', async () => {
    for (const p of ['/', '/index.html', '/spells/fireball', '/?window=hud']) {
      const res = await get(p);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(await res.text()).toContain('<title>Field Guide</title>');
      expect(res.headers.get('content-security-policy')).toBe(buildContentSecurityPolicy());
    }
  });

  it('falls back to index.html for navigations even when the path has a dot', async () => {
    const res = await get('/character/demo.sheet', { headers: { accept: 'text/html,application/xhtml+xml' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
  });

  it('returns 404 for missing assets instead of index.html', async () => {
    expect((await get('/main-OLD.js')).status).toBe(404);
    expect((await get('/fonts/missing.woff2')).status).toBe(404);
  });

  it('never serves files outside the build folder', async () => {
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2Fsecret.txt', '/%2E%2E%2Fsecret.txt', '/fonts/..%5C..%5Csecret.txt']) {
      const res = await get(p);
      expect(res.status, p).not.toBe(200);
    }
  });

  it('rejects other hosts and methods', async () => {
    expect((await handler(new Request('app://elsewhere/index.html'))).status).toBe(404);
    expect((await get('/index.html', { method: 'POST', body: 'x' })).status).toBe(405);
    const head = await get('/main-ABC123.js', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('allows exactly the critical-CSS onload handler by hash', () => {
    const hash = createHash('sha256').update("this.media='all'").digest('base64');
    const csp = buildContentSecurityPolicy();
    expect(csp).toContain(`script-src 'self' 'unsafe-hashes' 'sha256-${hash}'`);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toContain("object-src 'none'");
  });
});
