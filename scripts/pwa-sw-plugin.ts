import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';

const PRECACHE_EXCLUDES = new Set(['/_headers', '/sw.js', '/robots.txt']);

function shouldPrecacheUrl(rel: string): boolean {
    if (PRECACHE_EXCLUDES.has(rel)) return false;
    if (/(?:^|\/)(?:README\.md|LICENSE|THREE-LICENSE)$/i.test(rel)) return false;
    // Modern PWA browsers always use .woff2; cache legacy .woff and non-Latin/Vietnamese
    // font subsets lazily via shell-cache-first instead of downloading them eagerly on install.
    if (rel.endsWith('.woff')) return false;
    if (rel.endsWith('.woff2') && /(?:cyrillic|greek)/i.test(rel)) return false;
    return true;
}

function collectPrecacheUrls(distDir: string, currentDir = distDir): string[] {
    const urls: string[] = [];
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isDirectory()) {
            urls.push(...collectPrecacheUrls(distDir, fullPath));
            continue;
        }
        if (entry.name.endsWith('.map') || entry.name.endsWith('.txt')) continue;
        const rel = `/${path.relative(distDir, fullPath).split(path.sep).join('/')}`;
        if (!shouldPrecacheUrl(rel)) continue;
        urls.push(rel);
    }
    return urls.sort();
}

function buildServiceWorkerSource(rootDir: string, version: string, precacheUrls: string[]) {
    const policyPath = path.join(rootDir, 'src', 'pwa', 'sw-policy.mjs');
    const runtimePath = path.join(rootDir, 'src', 'pwa', 'sw-runtime.js');
    const policySource = fs
        .readFileSync(policyPath, 'utf8')
        .replace(/^export\s+(?=(?:const|function)\b)/gm, '');
    const runtimeSource = fs
        .readFileSync(runtimePath, 'utf8')
        .replace('__BOOKARIA_SW_VERSION__', JSON.stringify(version))
        .replace('__BOOKARIA_PRECACHE_URLS__', JSON.stringify(precacheUrls, null, 4));
    return `${policySource}\n${runtimeSource}`;
}

export function pwaSwPlugin(): Plugin {
    let resolvedConfig: ResolvedConfig;

    return {
        name: 'bookaria-pwa-sw',
        configResolved(config) {
            resolvedConfig = config;
        },
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                if (req.url !== '/sw.js') {
                    next();
                    return;
                }
                const source = buildServiceWorkerSource(resolvedConfig.root, 'dev', []);
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
                res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
                res.setHeader('Service-Worker-Allowed', '/');
                res.end(source);
            });
        },
        closeBundle() {
            if (resolvedConfig.command !== 'build') return;
            const outDir = path.resolve(resolvedConfig.root, resolvedConfig.build.outDir);
            if (!fs.existsSync(outDir)) return;

            const precacheUrls = collectPrecacheUrls(outDir);
            const draft = buildServiceWorkerSource(
                resolvedConfig.root,
                'placeholder',
                precacheUrls,
            );
            const hasher = createHash('sha256').update(draft);
            for (const url of precacheUrls) {
                const filePath = path.join(outDir, url.slice(1));
                hasher.update(url).update(fs.readFileSync(filePath));
            }
            const hash = hasher.digest('hex').slice(0, 12);
            const finalSource = buildServiceWorkerSource(resolvedConfig.root, hash, precacheUrls);
            fs.writeFileSync(path.join(outDir, 'sw.js'), finalSource, 'utf8');
        },
    };
}
