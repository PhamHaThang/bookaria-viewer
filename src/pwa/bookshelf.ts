import { SlugSchema } from '../shared/contracts/common.schema';
import type { PublicBook } from '../shared/contracts/dto.schema';

export const BOOKSHELF_STORAGE_KEY = 'bookaria.bookshelf.v1';
const MAX_SHELF_BOOKS = 24;

export interface ShelfBook {
    slug: string;
    title: string;
    author: string;
    coverUrl: string | null;
    language: string;
    ageMin: number | null;
    ageMax: number | null;
    pageCount: number;
    arPageCount: number;
    versionNo: number;
    savedOffline: boolean;
    openedAt: number;
}

export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        return null;
    }
}

function isSafeHttpUrl(raw: unknown): raw is string {
    if (typeof raw !== 'string' || !raw) return false;
    try {
        const parsed = new URL(raw);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

function sanitizeAge(raw: unknown): number | null {
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 150 ? raw : null;
}

function sanitizeShelfEntry(raw: unknown): ShelfBook | null {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    const slugResult = SlugSchema.safeParse(item.slug);
    if (!slugResult.success) return null;
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : null;
    if (!title) return null;
    const author =
        typeof item.author === 'string' && item.author.trim() ? item.author.trim() : 'Bookaria';
    const language =
        typeof item.language === 'string' && item.language.trim() ? item.language.trim() : 'vi';
    const pageCount =
        typeof item.pageCount === 'number' && Number.isFinite(item.pageCount) && item.pageCount > 0
            ? Math.floor(item.pageCount)
            : 1;
    const arPageCount =
        typeof item.arPageCount === 'number' &&
        Number.isFinite(item.arPageCount) &&
        item.arPageCount >= 0
            ? Math.floor(item.arPageCount)
            : 0;
    const versionNo =
        typeof item.versionNo === 'number' && Number.isFinite(item.versionNo) && item.versionNo > 0
            ? Math.floor(item.versionNo)
            : 1;
    const openedAt =
        typeof item.openedAt === 'number' && Number.isFinite(item.openedAt) ? item.openedAt : 0;

    return {
        slug: slugResult.data,
        title,
        author,
        coverUrl: isSafeHttpUrl(item.coverUrl) ? item.coverUrl : null,
        language,
        ageMin: sanitizeAge(item.ageMin),
        ageMax: sanitizeAge(item.ageMax),
        pageCount,
        arPageCount,
        versionNo,
        savedOffline: item.savedOffline === true,
        openedAt,
    };
}

function sortShelf(items: ShelfBook[]): ShelfBook[] {
    return [...items].sort((a, b) => {
        if (a.savedOffline !== b.savedOffline) return a.savedOffline ? -1 : 1;
        return b.openedAt - a.openedAt;
    });
}

function trimShelf(items: ShelfBook[]): ShelfBook[] {
    const sorted = sortShelf(items);
    if (sorted.length <= MAX_SHELF_BOOKS) return sorted;
    return sorted.slice(0, MAX_SHELF_BOOKS);
}

function writeShelf(items: ShelfBook[], storage: StorageLike | null): ShelfBook[] {
    const normalized = trimShelf(items);
    if (!storage) return normalized;
    try {
        storage.setItem(BOOKSHELF_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
        // Ignore storage quota or privacy-mode errors.
    }
    return normalized;
}

export function loadBookshelf(storage: StorageLike | null = defaultStorage()): ShelfBook[] {
    if (!storage) return [];
    try {
        const raw = storage.getItem(BOOKSHELF_STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const seen = new Set<string>();
        const clean: ShelfBook[] = [];
        for (const item of parsed) {
            const entry = sanitizeShelfEntry(item);
            if (!entry || seen.has(entry.slug)) continue;
            seen.add(entry.slug);
            clean.push(entry);
        }
        return sortShelf(clean);
    } catch {
        return [];
    }
}

export function recordOpenedBook(
    info: PublicBook,
    options?: { savedOffline?: boolean; now?: number; storage?: StorageLike | null },
): ShelfBook[] {
    const storage = options?.storage === undefined ? defaultStorage() : options.storage;
    const existing = loadBookshelf(storage);
    const previous = existing.find((item) => item.slug === info.slug);
    const next: ShelfBook = {
        slug: info.slug,
        title: info.title,
        author: info.author.displayName,
        coverUrl: isSafeHttpUrl(info.coverUrl) ? info.coverUrl : null,
        language: info.language || 'vi',
        ageMin: sanitizeAge(info.ageMin),
        ageMax: sanitizeAge(info.ageMax),
        pageCount: info.pageCount,
        arPageCount: info.arPageCount,
        versionNo: info.version.versionNo,
        savedOffline: options?.savedOffline ?? previous?.savedOffline ?? false,
        openedAt: options?.now ?? Date.now(),
    };
    return writeShelf([next, ...existing.filter((item) => item.slug !== info.slug)], storage);
}

export function setBookOfflineFlag(
    slug: string,
    savedOffline: boolean,
    storage: StorageLike | null = defaultStorage(),
): ShelfBook[] {
    const existing = loadBookshelf(storage);
    const updated = existing.map((item) => (item.slug === slug ? { ...item, savedOffline } : item));
    return writeShelf(updated, storage);
}

export function clearAllOfflineFlags(storage: StorageLike | null = defaultStorage()): ShelfBook[] {
    const existing = loadBookshelf(storage);
    if (existing.every((item) => !item.savedOffline)) return existing;
    return writeShelf(
        existing.map((item) => ({ ...item, savedOffline: false })),
        storage,
    );
}
