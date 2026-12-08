import type { RouteHandler } from '../router/types';
import type { BookViewer } from '../viewer/book-viewer';

export function createHomeRoute(viewer: BookViewer, onRenderHome?: () => void): RouteHandler {
    return (_match, signal) => {
        if (signal.aborted) return;
        viewer.stop('');
        viewer.notice('');
        viewer.getUI().empty();
        onRenderHome?.();
        viewer.status('');
    };
}
