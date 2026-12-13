import { app, session, shell } from 'electron';

import { APP_HOST, APP_SCHEME } from './protocol';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** FIELD_GUIDE_DEV_URL is only honoured for http(s) on a loopback host. */
export function parseDevUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`FIELD_GUIDE_DEV_URL is not a URL: ${raw}`);
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`FIELD_GUIDE_DEV_URL must be http(s) on localhost/127.0.0.1/[::1], got ${raw}`);
  }
  return url;
}

export class UrlPolicy {
  constructor(private readonly devOrigin: string | null) {}

  /** Our own content: the app protocol, or the loopback dev server in development. */
  isAppUrl(raw: string): boolean {
    try {
      const url = new URL(raw);
      if (url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST) return true;
      return this.devOrigin !== null && url.origin === this.devOrigin;
    } catch {
      return false;
    }
  }

  /** Links that may be handed to the default browser. */
  isExternalLink(raw: string): boolean {
    try {
      const url = new URL(raw);
      return (url.protocol === 'https:' || url.protocol === 'http:') && !this.isAppUrl(raw);
    } catch {
      return false;
    }
  }
}

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

/**
 * Every webContents: no new windows, no navigation away from the app, no <webview>.
 * External http(s) links open in the default browser. Permissions are denied except
 * clipboard writes and fullscreen for our own pages.
 */
export function hardenWebContents(policy: UrlPolicy): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (policy.isExternalLink(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (policy.isAppUrl(url)) return;
      event.preventDefault();
      if (policy.isExternalLink(url)) void shell.openExternal(url);
    });
    contents.on('will-redirect', (event, url) => {
      if (!policy.isAppUrl(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(ALLOWED_PERMISSIONS.has(permission) && policy.isAppUrl(details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
    return ALLOWED_PERMISSIONS.has(permission) && policy.isAppUrl(requestingOrigin);
  });
}
