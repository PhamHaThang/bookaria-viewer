export declare const SHELL_CACHE_PREFIX: string;
export declare const MEDIA_CACHE_NAME: string;
export declare const API_CACHE_NAME: string;
export declare const MAX_MEDIA_ENTRIES: number;

export declare type FetchStrategy =
    | 'network-only'
    | 'shell-cache-first'
    | 'navigation-network-first'
    | 'api-network-first'
    | 'media-cache-first';

export declare function isBypassRoutePath(pathname: string): boolean;
export declare function isTrustedMediaHost(hostname: string): boolean;
export declare function isStaticShellPath(pathname: string): boolean;
export declare function isPublishedNavigationPath(pathname: string): boolean;
export declare function classifyRequest(input: {
    url: string;
    origin: string;
    method?: string;
    mode?: string;
    hasAuth?: boolean;
    hasRange?: boolean;
    clientPathname?: string | null;
    isDev?: boolean;
}): FetchStrategy;

export declare type ParsedByteRange = { ok: true; start: number; end: number } | { ok: false };
export declare function parseByteRange(
    rangeHeader: string | null | undefined,
    totalBytes: number,
): ParsedByteRange | null;
