export const SHELL_CACHE_PREFIX = 'bookaria-shell-';
export const MEDIA_CACHE_NAME = 'bookaria-media-v1';
export const API_CACHE_NAME = 'bookaria-api-v1';
export const MAX_MEDIA_ENTRIES = 350;

const STATIC_SHELL_PREFIXES = ['/assets/', '/vendor/', '/brand/', '/icons/'];
const STATIC_SHELL_EXACT = new Set([
    '/index.html',
    '/boot-theme.js',
    '/tracker-loader.js',
    '/favicon.svg',
    '/favicon.ico',
    '/apple-touch-icon.png',
    '/manifest.webmanifest',
]);

const PUBLIC_BOOK_API_RE = /^\/api\/v1\/public\/books\/[a-z0-9-]+$/i;
const PUBLIC_BOOKS_LIST_RE = /^\/api\/v1\/public\/books$/i;

export function isBypassRoutePath(pathname) {
    return (
        pathname === '/preview' ||
        pathname.startsWith('/preview/') ||
        pathname === '/embed' ||
        pathname.startsWith('/embed/')
    );
}

export function isTrustedMediaHost(hostname) {
    const host = hostname.toLowerCase();
    return (
        host === 'media.bookaria.id.vn' ||
        host === 'media-dev.bookaria.id.vn' ||
        host.endsWith('.r2.dev')
    );
}

export function isStaticShellPath(pathname) {
    if (STATIC_SHELL_EXACT.has(pathname)) return true;
    return STATIC_SHELL_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function isPublishedNavigationPath(pathname) {
    return pathname === '/' || pathname === '/b' || pathname.startsWith('/b/');
}

/**
 * Classify a fetch request for the Bookaria Viewer Service Worker.
 * @param {{
 *   url: string,
 *   origin: string,
 *   method?: string,
 *   mode?: string,
 *   hasAuth?: boolean,
 *   hasRange?: boolean,
 *   clientPathname?: string | null,
 *   isDev?: boolean,
 * }} input
 * @returns {'network-only' | 'shell-cache-first' | 'navigation-network-first' | 'api-network-first' | 'media-cache-first'}
 */
export function classifyRequest(input) {
    const method = (input.method || 'GET').toUpperCase();
    if (method !== 'GET') return 'network-only';
    if (input.hasAuth || input.hasRange) return 'network-only';

    let parsed;
    try {
        parsed = new URL(input.url);
    } catch {
        return 'network-only';
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'network-only';
    }

    const sameOrigin = parsed.origin === input.origin;
    const pathname = parsed.pathname;

    // Never intercept the service worker script itself.
    if (sameOrigin && pathname === '/sw.js') {
        return 'network-only';
    }

    // Never cache anything related to preview or studio embed sessions.
    if (sameOrigin && isBypassRoutePath(pathname)) {
        return 'network-only';
    }
    if (input.clientPathname && isBypassRoutePath(input.clientPathname)) {
        return 'network-only';
    }
    if (pathname.includes('/public/previews/')) {
        return 'network-only';
    }

    // Public published book catalog & metadata API: network-first with offline fallback.
    if (PUBLIC_BOOK_API_RE.test(pathname) && parsed.search === '') {
        return 'api-network-first';
    }
    if (PUBLIC_BOOKS_LIST_RE.test(pathname)) {
        return 'api-network-first';
    }

    // Immutable published R2 media assets (never presigned/query URLs).
    if (!sameOrigin && isTrustedMediaHost(parsed.hostname) && parsed.search === '') {
        return 'media-cache-first';
    }

    // In Vite dev mode, never cache same-origin app shell or navigations so HMR stays fresh.
    if (input.isDev) {
        return 'network-only';
    }

    if (sameOrigin) {
        if (input.mode === 'navigate') {
            return isPublishedNavigationPath(pathname)
                ? 'navigation-network-first'
                : 'network-only';
        }
        if (isStaticShellPath(pathname)) {
            return 'shell-cache-first';
        }
    }

    return 'network-only';
}
