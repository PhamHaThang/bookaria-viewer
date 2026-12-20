/* global self, caches, fetch, Request, URL */
// Bookaria Viewer Service Worker (assembled by scripts/pwa-sw-plugin.ts)

const SW_VERSION = __BOOKARIA_SW_VERSION__;
const PRECACHE_URLS = __BOOKARIA_PRECACHE_URLS__;
const IS_DEV = SW_VERSION === 'dev';
const SHELL_CACHE_NAME = `${SHELL_CACHE_PREFIX}${SW_VERSION}`;

self.addEventListener('install', (event) => {
    if (IS_DEV || PRECACHE_URLS.length === 0) {
        self.skipWaiting();
        return;
    }

    event.waitUntil(
        (async () => {
            const cache = await caches.open(SHELL_CACHE_NAME);
            await Promise.all(
                PRECACHE_URLS.map(async (url) => {
                    const response = await fetch(new Request(url, { cache: 'reload' }));
                    if (!response.ok) {
                        throw new Error(`Precache failed (${response.status}): ${url}`);
                    }
                    await cache.put(url, response);
                }),
            );
        })(),
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        (async () => {
            const keys = await caches.keys();
            await Promise.all(
                keys
                    .filter((key) => key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE_NAME)
                    .map((key) => caches.delete(key)),
            );
            await self.clients.claim();
        })(),
    );
});

self.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'SKIP_WAITING') {
        void self.skipWaiting();
    }
});

async function trimMediaCache(cache) {
    const keys = await cache.keys();
    if (keys.length <= MAX_MEDIA_ENTRIES) return;
    const excess = keys.length - MAX_MEDIA_ENTRIES;
    await Promise.all(keys.slice(0, excess).map((request) => cache.delete(request)));
}

async function handleShellCacheFirst(request) {
    const cache = await caches.open(SHELL_CACHE_NAME);
    const cached =
        (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
    if (cached) return cached;

    const response = await fetch(request);
    if (response.status === 200 && response.type === 'basic') {
        await cache.put(request, response.clone());
    }
    return response;
}

async function handleNavigationNetworkFirst(request) {
    try {
        return await fetch(request);
    } catch (error) {
        const cache = await caches.open(SHELL_CACHE_NAME);
        const fallback = await cache.match('/index.html');
        if (fallback) return fallback;
        throw error;
    }
}

async function handleApiNetworkFirst(request) {
    const cache = await caches.open(API_CACHE_NAME);
    const cacheKey = request.url;
    try {
        const response = await fetch(request);
        if (response.status === 200) {
            await cache.put(cacheKey, response.clone());
        } else if (response.status === 404 || response.status === 410) {
            // Taken down or unpublished: purge stale offline metadata immediately.
            await cache.delete(cacheKey);
        }
        return response;
    } catch (error) {
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
        throw error;
    }
}

async function buildMediaRangeResponse(cached, rangeHeader) {
    const headers = new Headers(cached.headers);
    headers.delete('content-encoding');
    const blob = await cached.blob();
    const total = blob.size;
    const range = parseByteRange(rangeHeader, total);

    if (range === null) {
        headers.set('accept-ranges', 'bytes');
        headers.set('content-length', String(total));
        return new Response(blob, {
            status: cached.status,
            statusText: cached.statusText,
            headers,
        });
    }

    if (!range.ok) {
        return new Response(null, {
            status: 416,
            statusText: 'Range Not Satisfiable',
            headers: {
                'accept-ranges': 'bytes',
                'content-range': `bytes */${total}`,
            },
        });
    }

    const slice = blob.slice(range.start, range.end + 1, headers.get('content-type') || blob.type);
    headers.set('accept-ranges', 'bytes');
    headers.set('content-range', `bytes ${range.start}-${range.end}/${total}`);
    headers.set('content-length', String(range.end - range.start + 1));

    return new Response(slice, {
        status: 206,
        statusText: 'Partial Content',
        headers,
    });
}

async function handleMediaCacheFirst(request, clientId) {
    if (clientId) {
        const client = await self.clients.get(clientId);
        if (client?.url) {
            try {
                if (isBypassRoutePath(new URL(client.url).pathname)) {
                    return fetch(request);
                }
            } catch {
                // Ignore malformed client URL.
            }
        }
    }

    const cache = await caches.open(MEDIA_CACHE_NAME);
    const cacheKey = request.url;
    const cached = await cache.match(cacheKey);
    if (cached) {
        const rangeHeader = request.headers.get('range');
        if (rangeHeader) {
            return buildMediaRangeResponse(cached, rangeHeader);
        }
        return cached;
    }

    const response = await fetch(request);
    if (response.status === 200 && (response.type === 'cors' || response.type === 'basic')) {
        await cache.put(cacheKey, response.clone());
        void trimMediaCache(cache);
    }
    return response;
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const strategy = classifyRequest({
        url: request.url,
        origin: self.location.origin,
        method: request.method,
        mode: request.mode,
        hasAuth: request.headers.has('authorization'),
        hasRange: request.headers.has('range'),
        isDev: IS_DEV,
    });

    if (strategy === 'network-only') return;

    if (strategy === 'shell-cache-first') {
        event.respondWith(handleShellCacheFirst(request));
        return;
    }

    if (strategy === 'navigation-network-first') {
        event.respondWith(handleNavigationNetworkFirst(request));
        return;
    }

    if (strategy === 'api-network-first') {
        event.respondWith(handleApiNetworkFirst(request));
        return;
    }

    if (strategy === 'media-cache-first') {
        event.respondWith(handleMediaCacheFirst(request, event.clientId));
    }
});
