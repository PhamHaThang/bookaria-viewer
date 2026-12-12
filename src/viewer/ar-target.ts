export type ArTargetResolution = {
    /** Index of the AR-capable page to scan, or -1 if the book has no AR pages. */
    target: number;
    /** True when the caller explicitly requested a page whose marker mode is NONE, so AR skipped to another page. */
    skippedRequestedNone: boolean;
};

const hasArMarker = (page: { marker: { mode: string } } | undefined) =>
    Boolean(page && page.marker.mode !== 'NONE');

function nearestArIndex(pages: ReadonlyArray<{ marker: { mode: string } }>, fromIndex: number) {
    const start = Math.max(0, Math.min(pages.length - 1, fromIndex));
    for (let i = start; i < pages.length; i++) {
        if (hasArMarker(pages[i])) return i;
    }
    for (let i = start - 1; i >= 0; i--) {
        if (hasArMarker(pages[i])) return i;
    }
    return -1;
}

/**
 * Picks an AR-capable page index when entering or staying in AR scanning mode.
 * Never returns a NONE-marker page while the book still has at least one AR page.
 */
export function resolveArTargetIndex(
    pages: ReadonlyArray<{ marker: { mode: string } }>,
    preferredIndex?: number,
    currentIndex = 0,
): ArTargetResolution {
    if (!pages.length) return { target: -1, skippedRequestedNone: false };

    if (preferredIndex !== undefined && pages[preferredIndex]) {
        if (hasArMarker(pages[preferredIndex])) {
            return { target: preferredIndex, skippedRequestedNone: false };
        }
        return {
            target: nearestArIndex(pages, preferredIndex),
            skippedRequestedNone: true,
        };
    }

    if (hasArMarker(pages[currentIndex])) {
        return { target: currentIndex, skippedRequestedNone: false };
    }

    return {
        target: nearestArIndex(pages, currentIndex),
        skippedRequestedNone: false,
    };
}
