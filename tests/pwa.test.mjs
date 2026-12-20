import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import {
    clearAllOfflineFlags,
    loadBookshelf,
    recordOpenedBook,
    setBookOfflineFlag,
} from '../src/pwa/bookshelf.ts';
import {
    clearBookCaches,
    collectPublishedBookUrls,
    formatStorageBytes,
    getPwaStorageStats,
} from '../src/pwa/offline-book.ts';
import { parseBookariaQrPath } from '../src/pwa/qr-scanner.ts';
import { classifyRequest, isBypassRoutePath, parseByteRange } from '../src/pwa/sw-policy.mjs';

const ORIGIN = 'https://bookaria-viewer.pages.dev';

test('PWA SW policy caches app shell, vendor assets, and published navigations', () => {
    assert.equal(
        classifyRequest({ url: `${ORIGIN}/assets/index-abc123.js`, origin: ORIGIN }),
        'shell-cache-first',
    );
    assert.equal(
        classifyRequest({
            url: `${ORIGIN}/vendor/mindar-1.2.5/mindar-image.prod.js`,
            origin: ORIGIN,
        }),
        'shell-cache-first',
    );
    assert.equal(
        classifyRequest({
            url: `${ORIGIN}/vendor/draco-0.161.0/draco_decoder.wasm`,
            origin: ORIGIN,
        }),
        'shell-cache-first',
    );
    assert.equal(
        classifyRequest({ url: `${ORIGIN}/icons/icon-512.png`, origin: ORIGIN }),
        'shell-cache-first',
    );
    assert.equal(
        classifyRequest({ url: `${ORIGIN}/manifest.webmanifest`, origin: ORIGIN }),
        'shell-cache-first',
    );
    assert.equal(
        classifyRequest({ url: `${ORIGIN}/`, origin: ORIGIN, mode: 'navigate' }),
        'navigation-network-first',
    );
    assert.equal(
        classifyRequest({
            url: `${ORIGIN}/b/he-mat-troi/p/2`,
            origin: ORIGIN,
            mode: 'navigate',
        }),
        'navigation-network-first',
    );
});

test('PWA SW policy uses network-first for public book API and cache-first for immutable R2 media', () => {
    assert.equal(
        classifyRequest({
            url: 'https://bookaria-backend.up.railway.app/api/v1/public/books/he-mat-troi',
            origin: ORIGIN,
        }),
        'api-network-first',
    );
    assert.equal(
        classifyRequest({
            url: `${ORIGIN}/api/v1/public/books/dai-duong-xanh`,
            origin: ORIGIN,
        }),
        'api-network-first',
    );
    assert.equal(
        classifyRequest({
            url: `${ORIGIN}/api/v1/public/books?sort=newest&page=1&limit=12`,
            origin: ORIGIN,
        }),
        'api-network-first',
    );
    assert.equal(
        classifyRequest({
            url: 'https://media.bookaria.id.vn/books/abc/v1/manifest.json',
            origin: ORIGIN,
        }),
        'media-cache-first',
    );
    assert.equal(
        classifyRequest({
            url: 'https://pub-123456.r2.dev/assets/model.glb',
            origin: ORIGIN,
        }),
        'media-cache-first',
    );
    assert.equal(
        classifyRequest({
            url: 'https://media.bookaria.id.vn/books/abc/v1/audio.mp3',
            origin: ORIGIN,
            hasRange: true,
        }),
        'media-cache-first',
    );
    assert.equal(
        classifyRequest({
            url: 'https://media.bookaria.id.vn/books/abc/v1/clip.mp4',
            origin: ORIGIN,
            hasRange: true,
        }),
        'media-cache-first',
    );
});

test('PWA SW policy strictly bypasses previews, embeds, signed URLs, POST telemetry, non-media Range, and /sw.js', () => {
    const networkOnlyCases = [
        { url: `${ORIGIN}/sw.js` },
        { url: `${ORIGIN}/preview/abc123`, mode: 'navigate' },
        { url: `${ORIGIN}/embed`, mode: 'navigate' },
        { url: `${ORIGIN}/embed/something`, mode: 'navigate' },
        {
            url: 'https://bookaria-backend.up.railway.app/api/v1/public/previews/token123',
        },
        {
            url: 'https://bookaria-backend.up.railway.app/api/v1/public/events',
            method: 'POST',
        },
        {
            url: 'https://bookaria-backend.up.railway.app/api/v1/public/reports',
            method: 'POST',
        },
        {
            url: 'https://bookaria-backend.up.railway.app/api/v1/public/books/he-mat-troi',
            hasRange: true,
        },
        {
            url: `${ORIGIN}/assets/index-abc123.js`,
            hasRange: true,
        },
        {
            url: 'https://media.bookaria.id.vn/books/abc/v1/audio.mp3?X-Amz-Signature=deadbeef',
            hasRange: true,
        },
        {
            url: 'https://media.bookaria.id.vn/books/abc/v1/private.glb?X-Amz-Signature=deadbeef',
        },
        {
            url: 'https://media.bookaria.id.vn/books/abc/v1/manifest.json',
            clientPathname: '/preview/abc123',
        },
        {
            url: 'https://media.bookaria.id.vn/books/abc/v1/manifest.json',
            clientPathname: '/embed',
        },
        {
            url: 'https://bookaria-backend.up.railway.app/api/v1/public/books/he-mat-troi',
            hasAuth: true,
        },
        {
            url: `${ORIGIN}/assets/index.js`,
            isDev: true,
        },
    ];

    for (const input of networkOnlyCases) {
        assert.equal(
            classifyRequest({ origin: ORIGIN, ...input }),
            'network-only',
            `Expected network-only for ${JSON.stringify(input)}`,
        );
    }

    assert.equal(isBypassRoutePath('/preview/token'), true);
    assert.equal(isBypassRoutePath('/embed'), true);
    assert.equal(isBypassRoutePath('/b/he-mat-troi'), false);
});

test('collectPublishedBookUrls deduplicates immutable assets and excludes signed query URLs', () => {
    const info = {
        slug: 'he-mat-troi',
        title: 'Hệ Mặt Trời',
        description: null,
        author: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Bookaria' },
        coverUrl: 'https://media.bookaria.id.vn/covers/c1.jpg',
        language: 'vi',
        ageMin: null,
        ageMax: null,
        version: {
            id: '22222222-2222-4222-8222-222222222222',
            versionNo: 1,
            publishedAt: '2026-12-01T00:00:00.000Z',
        },
        manifestUrl: 'https://media.bookaria.id.vn/books/b1/v1/manifest.json',
        pageCount: 1,
        arPageCount: 1,
        downloadBytes: 1024,
        printPdfUrl: null,
    };
    const manifest = {
        schemaVersion: 1,
        bookId: '33333333-3333-4333-8333-333333333333',
        version: 1,
        title: 'Hệ Mặt Trời',
        trackerEngine: 'mindar',
        generatedAt: '2026-12-01T00:00:00.000Z',
        targetGroups: [
            {
                group: 0,
                mindUrl: 'https://media.bookaria.id.vn/books/b1/v1/group-0.mind',
                pageIds: ['44444444-4444-4444-8444-444444444444'],
            },
        ],
        pages: [
            {
                pageId: '44444444-4444-4444-8444-444444444444',
                title: 'Trang 1',
                aspect: 1.4,
                imageUrl: 'https://media.bookaria.id.vn/books/b1/v1/p1.webp',
                thumbnailUrl: 'https://media.bookaria.id.vn/books/b1/v1/p1-thumb.webp',
                group: 0,
                targetIndex: 0,
                marker: { mode: 'IMAGE' },
                settings: {},
                scene: { schemaVersion: 1, objects: [], interactions: [] },
            },
        ],
        assets: {
            '55555555-5555-4555-8555-555555555555': {
                type: 'MODEL_3D',
                url: 'https://media.bookaria.id.vn/assets/sun.glb',
                size: 512,
            },
            '66666666-6666-4666-8666-666666666666': {
                type: 'AUDIO',
                url: 'https://media.bookaria.id.vn/assets/signed.mp3?token=secret',
                size: 256,
            },
        },
        credits: [],
    };

    const urls = collectPublishedBookUrls(info, manifest);
    assert.deepEqual(urls, [
        'https://media.bookaria.id.vn/books/b1/v1/manifest.json',
        'https://media.bookaria.id.vn/covers/c1.jpg',
        'https://media.bookaria.id.vn/books/b1/v1/group-0.mind',
        'https://media.bookaria.id.vn/books/b1/v1/p1.webp',
        'https://media.bookaria.id.vn/books/b1/v1/p1-thumb.webp',
        'https://media.bookaria.id.vn/assets/sun.glb',
    ]);
});

test('PWA manifest and required PNG icons exist with valid metadata', () => {
    const publicDir = path.resolve(import.meta.dirname, '../public');
    const manifestPath = path.join(publicDir, 'manifest.webmanifest');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.scope, '/');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

    for (const icon of manifest.icons) {
        const iconPath = path.join(publicDir, icon.src.replace(/^\//, ''));
        assert.equal(fs.existsSync(iconPath), true, `Missing PWA icon ${icon.src}`);
    }
});

test('bookshelf records opened books with language and age, sorts offline-saved books first, and updates flags', () => {
    const store = new Map();
    const storage = {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, value),
    };
    const makeInfo = (slug, title, overrides = {}) => ({
        slug,
        title,
        description: null,
        author: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Bookaria' },
        coverUrl: `https://media.bookaria.id.vn/covers/${slug}.jpg`,
        language: 'vi',
        ageMin: null,
        ageMax: null,
        version: {
            id: '22222222-2222-4222-8222-222222222222',
            versionNo: 1,
            publishedAt: '2026-12-01T00:00:00.000Z',
        },
        manifestUrl: `https://media.bookaria.id.vn/books/${slug}/v1/manifest.json`,
        pageCount: 6,
        arPageCount: 2,
        downloadBytes: 1024,
        printPdfUrl: null,
        ...overrides,
    });

    recordOpenedBook(makeInfo('book-a', 'Sách A', { language: 'en', ageMin: 6, ageMax: 10 }), {
        now: 1000,
        storage,
    });
    recordOpenedBook(makeInfo('book-b', 'Sách B'), { now: 2000, storage });
    assert.deepEqual(
        loadBookshelf(storage).map((b) => b.slug),
        ['book-b', 'book-a'],
    );

    setBookOfflineFlag('book-a', true, storage);
    const shelf = loadBookshelf(storage);
    assert.deepEqual(
        shelf.map((b) => ({ slug: b.slug, savedOffline: b.savedOffline })),
        [
            { slug: 'book-a', savedOffline: true },
            { slug: 'book-b', savedOffline: false },
        ],
    );
    assert.equal(shelf[0].language, 'en');
    assert.equal(shelf[0].ageMin, 6);
    assert.equal(shelf[0].ageMax, 10);

    // Re-opening preserves savedOffline flag when omitted
    recordOpenedBook(makeInfo('book-a', 'Sách A (Mới)'), { now: 3000, storage });
    assert.equal(loadBookshelf(storage)[0].savedOffline, true);
    assert.equal(loadBookshelf(storage)[0].title, 'Sách A (Mới)');
});

test('parseBookariaQrPath parses published and preview Bookaria QR URLs and rejects unsafe payloads', () => {
    const validToken = 'a'.repeat(32);
    assert.equal(
        parseBookariaQrPath('https://viewer.bookaria.id.vn/b/he-mat-troi'),
        '/b/he-mat-troi',
    );
    assert.equal(
        parseBookariaQrPath('https://viewer.bookaria.id.vn/b/he-mat-troi?mode=ar&utm_source=print'),
        '/b/he-mat-troi?mode=ar',
    );
    assert.equal(
        parseBookariaQrPath('https://viewer.bookaria.id.vn/b/he-mat-troi/p/3'),
        '/b/he-mat-troi/p/3',
    );
    assert.equal(
        parseBookariaQrPath('https://viewer.bookaria.id.vn/b/he-mat-troi/ar/p/2'),
        '/b/he-mat-troi/ar/p/2',
    );
    assert.equal(
        parseBookariaQrPath(`https://viewer.bookaria.id.vn/preview/${validToken}?mode=ar`),
        `/preview/${validToken}?mode=ar`,
    );
    assert.equal(parseBookariaQrPath('/b/dai-duong-xanh'), '/b/dai-duong-xanh');

    assert.equal(parseBookariaQrPath('https://evil.example/login'), null);
    assert.equal(parseBookariaQrPath('javascript:alert(1)'), null);
    assert.equal(parseBookariaQrPath('https://viewer.bookaria.id.vn/preview/too-short'), null);
    assert.equal(parseBookariaQrPath('https://viewer.bookaria.id.vn/b/he-mat-troi/p/0'), null);
    assert.equal(parseBookariaQrPath('plain text'), null);
});

test('clearBookCaches removes media and API caches while preserving shell cache and clears offline flags', async () => {
    const cacheMap = new Map([
        ['bookaria-shell-abc123', ['/index.html', '/assets/index.js']],
        [
            'bookaria-media-v1',
            ['https://media.bookaria.id.vn/a.glb', 'https://media.bookaria.id.vn/b.webp'],
        ],
        ['bookaria-api-v1', ['https://viewer.bookaria.id.vn/api/v1/public/books']],
    ]);
    const mockCaches = {
        has: async (name) => cacheMap.has(name),
        open: async (name) => ({
            keys: async () => cacheMap.get(name) ?? [],
            match: async () =>
                new Response(new Uint8Array(1024), { headers: { 'content-length': '1024' } }),
        }),
        delete: async (name) => cacheMap.delete(name),
    };

    const before = await getPwaStorageStats(mockCaches);
    assert.equal(before.mediaEntries, 2);
    assert.equal(before.apiEntries, 1);
    assert.equal(before.cacheBytes, 3072);

    await clearBookCaches(mockCaches);
    assert.equal(cacheMap.has('bookaria-shell-abc123'), true);
    assert.equal(cacheMap.has('bookaria-media-v1'), false);
    assert.equal(cacheMap.has('bookaria-api-v1'), false);

    const after = await getPwaStorageStats(mockCaches);
    assert.equal(after.mediaEntries, 0);
    assert.equal(after.apiEntries, 0);
    assert.equal(after.cacheBytes, 0);

    const store = new Map();
    const storage = {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, value),
    };
    recordOpenedBook(
        {
            slug: 'he-mat-troi',
            title: 'Hệ Mặt Trời',
            description: null,
            author: { id: '11111111-1111-4111-8111-111111111111', displayName: 'Bookaria' },
            coverUrl: null,
            language: 'vi',
            ageMin: null,
            ageMax: null,
            version: {
                id: '22222222-2222-4222-8222-222222222222',
                versionNo: 1,
                publishedAt: '2026-12-01T00:00:00.000Z',
            },
            manifestUrl: 'https://media.bookaria.id.vn/books/b1/v1/manifest.json',
            pageCount: 4,
            arPageCount: 1,
            downloadBytes: 512,
            printPdfUrl: null,
        },
        { savedOffline: true, now: 1000, storage },
    );
    assert.equal(loadBookshelf(storage)[0].savedOffline, true);
    clearAllOfflineFlags(storage);
    assert.equal(loadBookshelf(storage)[0].savedOffline, false);

    assert.equal(formatStorageBytes(0), '0 B');
    assert.equal(formatStorageBytes(512), '512 B');
    assert.equal(formatStorageBytes(1024 * 1024 * 12.5), '12,5 MB');
});

test('parseByteRange handles open, bounded, suffix, clamped, unsatisfiable, and unsupported ranges', () => {
    assert.deepEqual(parseByteRange('bytes=0-', 10), { ok: true, start: 0, end: 9 });
    assert.deepEqual(parseByteRange('bytes=2-5', 10), { ok: true, start: 2, end: 5 });
    assert.deepEqual(parseByteRange('bytes=4-99', 10), { ok: true, start: 4, end: 9 });
    assert.deepEqual(parseByteRange('bytes=-3', 10), { ok: true, start: 7, end: 9 });
    assert.deepEqual(parseByteRange('bytes=-50', 10), { ok: true, start: 0, end: 9 });
    assert.deepEqual(parseByteRange('bytes=10-', 10), { ok: false });
    assert.deepEqual(parseByteRange('bytes=5-2', 10), { ok: false });
    assert.deepEqual(parseByteRange('bytes=0-1', 0), { ok: false });
    assert.deepEqual(parseByteRange('bytes=-0', 10), { ok: false });
    assert.equal(parseByteRange('bytes=-', 10), null);
    assert.equal(parseByteRange('bytes=0-1, 3-4', 10), null);
    assert.equal(parseByteRange('items=0-1', 10), null);
    assert.equal(parseByteRange(null, 10), null);
});

test('service worker serves offline cached audio/video Range requests as 206 Partial Content', async () => {
    const policyPath = path.resolve(import.meta.dirname, '../src/pwa/sw-policy.mjs');
    const runtimePath = path.resolve(import.meta.dirname, '../src/pwa/sw-runtime.js');
    const policySource = fs
        .readFileSync(policyPath, 'utf8')
        .replace(/^export\s+(?=(?:const|function)\b)/gm, '');
    const runtimeSource = fs
        .readFileSync(runtimePath, 'utf8')
        .replace('__BOOKARIA_SW_VERSION__', '"test-v1"')
        .replace('__BOOKARIA_PRECACHE_URLS__', '[]');

    const audioUrl = 'https://media.bookaria.id.vn/books/b1/v1/narration.mp3';
    const fullBytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const store = new Map([
        [
            audioUrl,
            new Response(fullBytes, {
                status: 200,
                headers: {
                    'content-type': 'audio/mpeg',
                    'content-length': String(fullBytes.byteLength),
                    'content-encoding': 'identity',
                },
            }),
        ],
    ]);

    const listeners = new Map();
    let networkCalls = 0;
    const context = {
        URL,
        Request,
        Response,
        Headers,
        caches: {
            open: async () => ({
                match: async (key) => store.get(typeof key === 'string' ? key : key.url)?.clone(),
                put: async (key, value) =>
                    store.set(typeof key === 'string' ? key : key.url, value),
                keys: async () => [...store.keys()],
                delete: async (key) => store.delete(key),
            }),
            keys: async () => ['bookaria-media-v1'],
            delete: async () => true,
        },
        fetch: async () => {
            networkCalls++;
            throw new Error('offline');
        },
        self: {
            location: { origin: ORIGIN },
            clients: { get: async () => null, claim: async () => {} },
            skipWaiting: async () => {},
            addEventListener: (type, fn) => listeners.set(type, fn),
        },
    };
    vm.runInNewContext(`${policySource}\n${runtimeSource}`, context);
    const fetchHandler = listeners.get('fetch');
    assert.equal(typeof fetchHandler, 'function');

    const dispatch = async (req) => {
        let responded;
        fetchHandler({
            request: req,
            clientId: '',
            respondWith: (promise) => {
                responded = promise;
            },
        });
        assert.ok(responded, 'Expected service worker to intercept media request');
        return responded;
    };

    // Open-ended initial range sent by <audio>
    const openRes = await dispatch(new Request(audioUrl, { headers: { range: 'bytes=0-' } }));
    assert.equal(openRes.status, 206);
    assert.equal(openRes.headers.get('content-range'), 'bytes 0-9/10');
    assert.equal(openRes.headers.get('content-length'), '10');
    assert.equal(openRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(openRes.headers.get('content-type'), 'audio/mpeg');
    assert.equal(openRes.headers.get('content-encoding'), null);
    assert.deepEqual([...new Uint8Array(await openRes.arrayBuffer())], [...fullBytes]);

    // Bounded range used when seeking
    const sliceRes = await dispatch(new Request(audioUrl, { headers: { range: 'bytes=3-6' } }));
    assert.equal(sliceRes.status, 206);
    assert.equal(sliceRes.headers.get('content-range'), 'bytes 3-6/10');
    assert.equal(sliceRes.headers.get('content-length'), '4');
    assert.deepEqual([...new Uint8Array(await sliceRes.arrayBuffer())], [3, 4, 5, 6]);

    // Unsatisfiable range returns 416
    const badRes = await dispatch(new Request(audioUrl, { headers: { range: 'bytes=50-' } }));
    assert.equal(badRes.status, 416);
    assert.equal(badRes.headers.get('content-range'), 'bytes */10');

    // No-Range request still returns cached 200 directly
    const fullRes = await dispatch(new Request(audioUrl));
    assert.equal(fullRes.status, 200);
    assert.deepEqual([...new Uint8Array(await fullRes.arrayBuffer())], [...fullBytes]);

    // Zero network calls made for any cached audio request
    assert.equal(networkCalls, 0);
});
