// Resolves a relative asset URI against a scene's base URL.
// Absolute, protocol-relative, data:, and blob: URIs are returned unchanged.

export const isAbsoluteUri = (uri) => /^[a-z][a-z0-9+.-]*:/i.test(uri) || uri.startsWith('//');

export function resolveUri(uri, baseUrl) {
  if (!baseUrl || !uri || isAbsoluteUri(uri)) return uri;
  const base = String(baseUrl);
  try {
    return new URL(uri, new URL(base, globalThis.location?.href)).href;
  } catch {
    // No page address (Node) and a relative base: join the two paths.
    if (uri.startsWith('/')) return uri;
    return base.slice(0, base.lastIndexOf('/') + 1) + uri;
  }
}
