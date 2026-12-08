import type { PublicBook } from '../shared/contracts/dto.schema';
import type { Manifest } from '../shared/contracts/manifest.schema';
import { MEDIA_CACHE_NAME } from './sw-policy.mjs';

function isCacheableMediaUrl(raw: string | null | undefined): raw is string {
    if (!raw) return false;
    try {
        const parsed = new URL(raw);
        return (
            (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.search === ''
        );
    } catch {
        return false;
    }
}

export function collectPublishedBookUrls(info: PublicBook, manifest: Manifest): string[] {
    const urls = new Set<string>();
    const add = (value: string | null | undefined) => {
        if (isCacheableMediaUrl(value)) urls.add(value);
    };

    add(info.manifestUrl);
    add(info.coverUrl);

    for (const group of manifest.targetGroups) {
        add(group.mindUrl);
    }
    for (const page of manifest.pages) {
        add(page.imageUrl);
        add(page.thumbnailUrl);
    }
    for (const asset of Object.values(manifest.assets)) {
        add(asset.url);
    }

    return [...urls];
}

export async function isBookCachedOffline(urls: string[]): Promise<boolean> {
    if (urls.length === 0 || typeof caches === 'undefined') return false;
    try {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        for (const url of urls) {
            const hit = await cache.match(url);
            if (!hit) return false;
        }
        return true;
    } catch {
        return false;
    }
}

export async function cacheBookOffline(
    urls: string[],
    options?: {
        onProgress?: (completed: number, total: number) => void;
        signal?: AbortSignal;
        concurrency?: number;
    },
): Promise<{ cached: number; failed: number }> {
    if (urls.length === 0 || typeof caches === 'undefined') {
        return { cached: 0, failed: 0 };
    }
    const cache = await caches.open(MEDIA_CACHE_NAME);
    const total = urls.length;
    const concurrency = Math.max(1, options?.concurrency ?? 4);
    let cursor = 0;
    let completed = 0;
    let cached = 0;
    let failed = 0;

    async function worker() {
        while (cursor < total) {
            if (options?.signal?.aborted) return;
            const url = urls[cursor++];
            try {
                const existing = await cache.match(url);
                if (existing) {
                    cached++;
                } else {
                    const response = await fetch(url, {
                        signal: options?.signal,
                        credentials: 'omit',
                        referrerPolicy: 'no-referrer',
                    });
                    if (
                        response.status === 200 &&
                        (response.type === 'cors' || response.type === 'basic')
                    ) {
                        await cache.put(url, response);
                        cached++;
                    } else {
                        failed++;
                    }
                }
            } catch {
                if (options?.signal?.aborted) return;
                failed++;
            }
            completed++;
            options?.onProgress?.(completed, total);
        }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
    return { cached, failed };
}

export async function removeBookOffline(urls: string[]): Promise<void> {
    if (urls.length === 0 || typeof caches === 'undefined') return;
    try {
        const cache = await caches.open(MEDIA_CACHE_NAME);
        await Promise.all(urls.map((url) => cache.delete(url)));
    } catch {
        // Ignore cache cleanup errors.
    }
}
