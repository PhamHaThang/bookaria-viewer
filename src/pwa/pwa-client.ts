import { Check, createElement, Download, Trash2 } from 'lucide';
import type { PublicBook } from '../shared/contracts/dto.schema';
import type { Manifest } from '../shared/contracts/manifest.schema';
import {
    clearAllOfflineFlags,
    loadBookshelf,
    recordOpenedBook,
    setBookOfflineFlag,
} from './bookshelf';
import {
    cacheBookOffline,
    clearBookCaches,
    collectPublishedBookUrls,
    formatStorageBytes,
    getPwaStorageStats,
    isBookCachedOffline,
    removeBookOffline,
} from './offline-book';

interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export interface PwaController {
    setPublishedBook(book: { info: PublicBook; manifest: Manifest } | null): void;
}

function isEmbedContext() {
    if (location.pathname === '/embed' || location.pathname.startsWith('/embed/')) return true;
    try {
        return window.self !== window.top;
    } catch {
        return true;
    }
}

function isStandaloneMode() {
    const nav = navigator as Navigator & { standalone?: boolean };
    return matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

function isIosSafari() {
    const ua = navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
    return isIos && isSafari;
}

export function initPwa(callbacks?: {
    onStatus?: (message: string) => void;
    onStorageCleared?: () => void;
}): PwaController {
    const noop: PwaController = {
        setPublishedBook() {},
    };

    if (isEmbedContext()) {
        return noop;
    }

    // Prevent accidental browser/trackpad/mobile pinch-zoom on app UI
    // while keeping 3D #viewport pointer/wheel gestures intact.
    const isInsideViewport = (target: EventTarget | null) =>
        target instanceof Element && target.closest('#viewport') !== null;

    for (const type of ['gesturestart', 'gesturechange', 'gestureend'] as const) {
        document.addEventListener(type, (event) => {
            event.preventDefault();
        });
    }

    for (const type of ['touchstart', 'touchmove'] as const) {
        document.addEventListener(
            type,
            (event) => {
                if (event.touches.length <= 1) return;
                if (isInsideViewport(event.target)) return;
                event.preventDefault();
            },
            { passive: false },
        );
    }

    // Trackpad pinch-to-zoom and Ctrl+wheel fire a wheel event with ctrlKey=true.
    window.addEventListener(
        'wheel',
        (event) => {
            if (event.ctrlKey) {
                event.preventDefault();
            }
        },
        { passive: false },
    );

    // Block Ctrl/Cmd +/-/0 page zoom shortcuts inside the standalone PWA app.
    if (isStandaloneMode()) {
        window.addEventListener('keydown', (event) => {
            if (
                (event.ctrlKey || event.metaKey) &&
                (event.key === '+' || event.key === '-' || event.key === '=' || event.key === '0')
            ) {
                event.preventDefault();
            }
        });
    }

    const updateBanner = document.getElementById('pwa-update');
    const updateReload = document.getElementById('pwa-update-reload') as HTMLButtonElement | null;
    const installButtons = ['install-app', 'home-install-app']
        .map((id) => document.getElementById(id) as HTMLButtonElement | null)
        .filter((el): el is HTMLButtonElement => el !== null);
    const iosDialog = document.getElementById('install-ios-dialog') as HTMLDialogElement | null;
    const saveOfflineButton = document.getElementById('save-offline') as HTMLButtonElement | null;
    const storageButton = document.getElementById('home-storage-btn') as HTMLButtonElement | null;
    const storageDialog = document.getElementById('storage-dialog') as HTMLDialogElement | null;
    const storageUsageEl = document.getElementById('storage-usage');
    const storageDetailsEl = document.getElementById('storage-details');
    const storageStatusEl = document.getElementById('storage-status');
    const storageClearBtn = document.getElementById(
        'storage-clear-btn',
    ) as HTMLButtonElement | null;

    // 1. Service Worker registration & controlled update banner
    let waitingWorker: ServiceWorker | null = null;
    let reloading = false;

    const showUpdateBanner = (worker: ServiceWorker) => {
        waitingWorker = worker;
        if (updateBanner) updateBanner.hidden = false;
    };

    updateReload?.addEventListener('click', () => {
        if (!waitingWorker) return;
        updateReload.disabled = true;
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    });

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (reloading) return;
            reloading = true;
            window.location.reload();
        });

        const registerSw = async () => {
            try {
                const registration = await navigator.serviceWorker.register('/sw.js', {
                    scope: '/',
                    updateViaCache: 'none',
                });

                if (registration.waiting && navigator.serviceWorker.controller) {
                    showUpdateBanner(registration.waiting);
                }

                document.addEventListener('visibilitychange', () => {
                    if (!document.hidden) {
                        void registration.update().catch(() => {});
                    }
                });

                registration.addEventListener('updatefound', () => {
                    const installing = registration.installing;
                    if (!installing) return;
                    installing.addEventListener('statechange', () => {
                        if (
                            installing.state === 'installed' &&
                            navigator.serviceWorker.controller
                        ) {
                            showUpdateBanner(installing);
                        }
                    });
                });
            } catch {
                // Keep reading experience uninterrupted when SW registration is unavailable.
            }
        };

        if (document.readyState === 'complete') {
            void registerSw();
        } else {
            window.addEventListener('load', () => void registerSw(), { once: true });
        }
    }

    // 2. Install App prompt (Chromium beforeinstallprompt + iOS Safari guide)
    let deferredPrompt: BeforeInstallPromptEvent | null = null;
    const standalone = isStandaloneMode();
    const iosGuideAvailable = !standalone && isIosSafari();

    const syncInstallButtons = () => {
        const hidden = standalone || (!deferredPrompt && !iosGuideAvailable);
        for (const button of installButtons) {
            button.hidden = hidden;
        }
    };

    syncInstallButtons();

    window.addEventListener('beforeinstallprompt', (event) => {
        event.preventDefault();
        deferredPrompt = event as BeforeInstallPromptEvent;
        syncInstallButtons();
    });

    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        for (const button of installButtons) {
            button.hidden = true;
        }
    });

    const handleInstallClick = async () => {
        if (deferredPrompt) {
            const promptEvent = deferredPrompt;
            deferredPrompt = null;
            syncInstallButtons();
            try {
                await promptEvent.prompt();
                const choice = await promptEvent.userChoice;
                if (choice.outcome !== 'accepted') {
                    // Browser only fires a new beforeinstallprompt on next eligibility.
                    syncInstallButtons();
                }
            } catch {
                syncInstallButtons();
            }
            return;
        }
        if (iosGuideAvailable && iosDialog && !iosDialog.open) {
            iosDialog.showModal();
        }
    };

    for (const button of installButtons) {
        button.addEventListener('click', () => void handleInstallClick());
    }

    // 3. Offline Book Save for published books
    let activeSlug: string | null = null;
    let activeUrls: string[] = [];
    let isSaved = false;
    let isSaving = false;
    let saveAbort: AbortController | null = null;

    const renderOfflineButton = (label: string, saved: boolean, disabled = false) => {
        if (!saveOfflineButton) return;
        saveOfflineButton.disabled = disabled;
        saveOfflineButton.title = saved
            ? 'Sách đã lưu ngoại tuyến. Bấm để xóa bản lưu.'
            : 'Tải trước toàn bộ trang và tài nguyên 3D để đọc khi không có mạng.';
        saveOfflineButton.replaceChildren(
            createElement(saved ? Check : Download, { 'aria-hidden': 'true' }),
            document.createTextNode(label),
        );
    };

    saveOfflineButton?.addEventListener('click', async () => {
        if (isSaving || activeUrls.length === 0) return;
        const slug = activeSlug;
        if (isSaved) {
            isSaving = true;
            renderOfflineButton('Đang xóa bản lưu…', false, true);
            await removeBookOffline(activeUrls);
            isSaving = false;
            isSaved = false;
            if (slug) setBookOfflineFlag(slug, false);
            renderOfflineButton('Lưu đọc ngoại tuyến', false, false);
            callbacks?.onStatus?.('Đã xóa dữ liệu ngoại tuyến của sách này.');
            return;
        }

        const urls = [...activeUrls];
        saveAbort?.abort();
        const abort = new AbortController();
        saveAbort = abort;
        isSaving = true;
        renderOfflineButton(`Đang lưu (0/${urls.length})…`, false, true);
        callbacks?.onStatus?.(`Đang tải bản lưu ngoại tuyến (0/${urls.length})…`);

        const result = await cacheBookOffline(urls, {
            signal: abort.signal,
            onProgress: (done, total) => {
                if (abort.signal.aborted) return;
                renderOfflineButton(`Đang lưu (${done}/${total})…`, false, true);
                callbacks?.onStatus?.(`Đang tải bản lưu ngoại tuyến (${done}/${total})…`);
            },
        });

        if (abort.signal.aborted) return;
        isSaving = false;
        isSaved = result.failed === 0 && result.cached === urls.length;
        if (slug) setBookOfflineFlag(slug, isSaved);
        renderOfflineButton(isSaved ? 'Đã lưu ngoại tuyến' : 'Lưu đọc ngoại tuyến', isSaved, false);
        callbacks?.onStatus?.(
            isSaved
                ? 'Đã lưu sách để đọc ngoại tuyến.'
                : 'Chưa lưu đủ tài nguyên ngoại tuyến. Hãy kiểm tra kết nối và thử lại.',
        );
    });

    // 4. PWA Storage management dialog (inspect & clear cached book resources)
    let clearingStorage = false;

    const refreshStorageDialog = async (statusMessage?: string) => {
        if (storageUsageEl) storageUsageEl.textContent = 'Đang kiểm tra…';
        if (storageDetailsEl) storageDetailsEl.textContent = '';
        if (storageClearBtn) storageClearBtn.disabled = true;

        const stats = await getPwaStorageStats();
        const offlineBooks = loadBookshelf().filter((book) => book.savedOffline).length;
        const hasCachedData = stats.mediaEntries > 0 || stats.apiEntries > 0 || offlineBooks > 0;

        if (storageUsageEl) {
            storageUsageEl.textContent = formatStorageBytes(stats.cacheBytes);
        }
        if (storageDetailsEl) {
            const mediaText = `${stats.mediaEntries.toLocaleString('vi-VN')} tệp tài nguyên`;
            const bookText = `${offlineBooks.toLocaleString('vi-VN')} sách đã lưu ngoại tuyến`;
            storageDetailsEl.textContent = `${mediaText} · ${bookText}`;
        }
        if (storageStatusEl) {
            storageStatusEl.textContent = statusMessage ?? '';
            storageStatusEl.hidden = !statusMessage;
        }
        if (storageClearBtn) {
            storageClearBtn.disabled = clearingStorage || !hasCachedData;
            storageClearBtn.replaceChildren(
                createElement(Trash2, { 'aria-hidden': 'true' }),
                document.createTextNode(clearingStorage ? 'Đang dọn…' : 'Xóa bộ nhớ đệm'),
            );
        }
    };

    if (storageButton) {
        storageButton.hidden = typeof caches === 'undefined';
        storageButton.addEventListener('click', () => {
            if (!storageDialog) return;
            if (!storageDialog.open) storageDialog.showModal();
            void refreshStorageDialog();
        });
    }

    storageClearBtn?.addEventListener('click', async () => {
        if (clearingStorage) return;
        clearingStorage = true;
        saveAbort?.abort();
        saveAbort = null;
        isSaving = false;
        if (storageClearBtn) {
            storageClearBtn.disabled = true;
            storageClearBtn.replaceChildren(
                createElement(Trash2, { 'aria-hidden': 'true' }),
                document.createTextNode('Đang dọn…'),
            );
        }

        await clearBookCaches();
        clearAllOfflineFlags();
        if (isSaved) {
            isSaved = false;
            renderOfflineButton('Lưu đọc ngoại tuyến', false, false);
        }
        clearingStorage = false;
        callbacks?.onStorageCleared?.();
        await refreshStorageDialog('Đã xóa toàn bộ bộ nhớ đệm sách và tài nguyên.');
    });

    return {
        setPublishedBook(book) {
            saveAbort?.abort();
            saveAbort = null;
            isSaving = false;
            isSaved = false;

            if (!book) {
                activeSlug = null;
                activeUrls = [];
                if (saveOfflineButton) saveOfflineButton.hidden = true;
                return;
            }

            const slug = book.info.slug;
            activeSlug = slug;
            recordOpenedBook(book.info);

            if (!saveOfflineButton || typeof caches === 'undefined') {
                activeUrls = [];
                if (saveOfflineButton) saveOfflineButton.hidden = true;
                return;
            }

            const urls = collectPublishedBookUrls(book.info, book.manifest);
            activeUrls = urls;
            if (urls.length === 0) {
                saveOfflineButton.hidden = true;
                return;
            }

            saveOfflineButton.hidden = false;
            renderOfflineButton('Lưu đọc ngoại tuyến', false, false);

            void isBookCachedOffline(urls).then((cached) => {
                if (activeUrls !== urls || isSaving) return;
                isSaved = cached;
                setBookOfflineFlag(slug, cached);
                renderOfflineButton(
                    cached ? 'Đã lưu ngoại tuyến' : 'Lưu đọc ngoại tuyến',
                    cached,
                    false,
                );
            });
        },
    };
}
