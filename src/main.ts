import { createDiscoverUI } from './pwa/discover-ui';
import { initPwa } from './pwa/pwa-client';
import { createQrScannerDialog } from './pwa/qr-scanner';
import { Router } from './router/router';
import { ROUTE_IDS, routePaths } from './router/routes';
import { createEmbedRoute } from './routes/embed.route';
import { createHomeRoute } from './routes/home.route';
import { PreviewRouteManager } from './routes/preview.route';
import { PublishedRouteManager } from './routes/published.route';
import { BookViewer } from './viewer/book-viewer';

const get = <T extends HTMLElement>(id: string) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing ${id}`);
    return element as T;
};

const router = new Router();

let publishedManager: PublishedRouteManager;
let previewManager: PreviewRouteManager;

const viewer = new BookViewer({
    onPageChange: (next) => {
        const publishedSlug = publishedManager.getLoadedSlug();
        const previewToken = previewManager.getLoadedToken();

        if (publishedSlug) {
            if (viewer.getMode() === 'ar') {
                void router.replace(routePaths.publishedAr(publishedSlug, next + 1));
            } else {
                void router.navigate(routePaths.publishedPage(publishedSlug, next + 1));
            }
        } else if (previewToken) {
            if (viewer.getMode() === 'ar') {
                void router.replace(routePaths.previewAr(previewToken, next + 1));
            } else {
                void router.navigate(routePaths.previewPage(previewToken, next + 1));
            }
        } else {
            void viewer.activate(next);
        }
    },

    onStartReading: () => {
        const publishedSlug = publishedManager.getLoadedSlug();
        const previewToken = previewManager.getLoadedToken();

        if (publishedSlug) {
            void router.navigate(
                routePaths.publishedPage(publishedSlug, viewer.getCurrentIndex() + 1),
            );
        } else if (previewToken) {
            void router.navigate(
                routePaths.previewPage(previewToken, viewer.getCurrentIndex() + 1),
            );
        } else {
            viewer.getUI().view('read');
            void viewer.showPage(0);
        }
    },

    onStartCamera: () => {
        const publishedSlug = publishedManager.getLoadedSlug();
        const previewToken = previewManager.getLoadedToken();

        if (publishedSlug) {
            void router.navigate(routePaths.publishedCamera(publishedSlug));
        } else if (previewToken) {
            void router.navigate(routePaths.previewCamera(previewToken));
        } else {
            viewer.showCamera();
        }
    },

    onCameraAccessAllow: () => {
        const slug = publishedManager.getLoadedSlug();
        const token = previewManager.getLoadedToken();
        const arIndex = viewer.getPreferredArIndex();
        const pageNo = arIndex >= 0 ? arIndex + 1 : undefined;
        if (slug) void router.replace(routePaths.publishedAr(slug, pageNo));
        else if (token) void router.replace(routePaths.previewAr(token, pageNo));
    },

    onCameraAccessBack: () => {
        const publishedSlug = publishedManager.getLoadedSlug();
        const previewToken = previewManager.getLoadedToken();

        if (publishedSlug) {
            void router.navigate(routePaths.published(publishedSlug));
        } else if (previewToken) {
            void router.navigate(routePaths.preview(previewToken));
        } else {
            viewer.showOverview();
        }
    },

    onArPageDetected: (foundIndex) => {
        const publishedSlug = publishedManager.getLoadedSlug();
        const previewToken = previewManager.getLoadedToken();

        if (publishedSlug) {
            void router.replace(routePaths.publishedAr(publishedSlug, foundIndex + 1));
        } else if (previewToken) {
            void router.replace(routePaths.previewAr(previewToken, foundIndex + 1));
        }
    },

    onNavigateHome: () => {
        const publishedSlug = publishedManager.getLoadedSlug();
        const previewToken = previewManager.getLoadedToken();

        if (publishedSlug) {
            if (router.getCurrentMatch()?.pathname === routePaths.published(publishedSlug)) {
                void router.navigate(routePaths.home());
            } else {
                void router.navigate(routePaths.published(publishedSlug));
            }
        } else if (previewToken) {
            void router.navigate(routePaths.preview(previewToken));
        } else {
            void router.navigate(routePaths.home());
        }
    },

    onFallbackToReading: () => {
        const publishedSlug = publishedManager.getLoadedSlug();
        const previewToken = previewManager.getLoadedToken();
        const targetPage = viewer.getCurrentIndex() + 1;

        if (publishedSlug) {
            void router.navigate(routePaths.publishedPage(publishedSlug, targetPage));
        } else if (previewToken) {
            void router.navigate(routePaths.previewPage(previewToken, targetPage));
        } else {
            void viewer.showPage(viewer.getCurrentIndex());
        }
    },

    onRetry: () => {
        const match = router.getCurrentMatch();
        if (match) {
            void router.navigate(match.path, { replace: true });
        }
    },
});

let discover: ReturnType<typeof createDiscoverUI> | null = null;

const pwa = initPwa({
    onStatus: (message) => viewer.status(message),
    onStorageCleared: () => discover?.refresh(),
});

publishedManager = new PublishedRouteManager(viewer, router, {
    onPublishedBookChange: (book) => pwa.setPublishedBook(book),
});
previewManager = new PreviewRouteManager(viewer, router);

let activeBook = '';
router.beforeEach((to) => {
    const identity = to.params.slug
        ? `book:${to.params.slug}`
        : to.params.token
          ? `preview:${to.params.token}`
          : to.pathname;
    const changed = identity !== activeBook;
    if (changed) {
        publishedManager.cleanupIfLeft();
        previewManager.cleanupIfLeft();
        viewer.clearBook();
        activeBook = identity;
    }
    if (to.pathname !== '/') {
        viewer.getUI().leaveEmpty();
    }
    viewer.setEmbed(to.pathname === '/embed');
    viewer.getUI().setContext({
        isPreview: to.pathname.startsWith('/preview/') || to.pathname === '/embed',
        scanEntry: changed || to.query.has('mode') ? to.query.get('mode') === 'ar' : undefined,
    });
});

const qrScanner = createQrScannerDialog({
    onScanPath: (path) => {
        void router.navigate(path);
    },
});

discover = createDiscoverUI({
    onOpenBook: (slug) => {
        void router.navigate(routePaths.published(slug));
    },
    onScanQr: () => {
        qrScanner.open();
    },
});

// Register routes
router.register({
    id: ROUTE_IDS.HOME,
    pattern: '/',
    handler: createHomeRoute(viewer, () => discover?.open()),
});

router.register({
    id: ROUTE_IDS.EMBED,
    pattern: '/embed',
    handler: createEmbedRoute(viewer),
});

for (const route of publishedManager.getRoutes()) {
    router.register(route);
}

for (const route of previewManager.getRoutes()) {
    router.register(route);
}

router.setNotFound((match) => {
    publishedManager.cleanupIfLeft();
    previewManager.cleanupIfLeft();
    viewer.clearBook();
    activeBook = '';
    viewer.getUI().loading();
    viewer.status('Không tìm thấy trang yêu cầu.');
    viewer.notice(`Đường dẫn "${match.pathname}" không tồn tại.`, { kind: 'error' });
});

// Setup global retry button
get('retry').addEventListener('click', () => {
    const match = router.getCurrentMatch();
    if (match) {
        void router.navigate(match.path, { replace: true });
    }
});

// Start router
void router.start();
