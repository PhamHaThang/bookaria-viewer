import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveArTargetIndex } from '../src/viewer/ar-target.ts';

const page = (mode) => ({ marker: { mode } });

test('keeps the requested page when it has an AR marker', () => {
    const pages = [page('NONE'), page('BOOKARIA_MARKER'), page('CUSTOM_MARKER')];
    assert.deepEqual(resolveArTargetIndex(pages, 1, 0), {
        target: 1,
        skippedRequestedNone: false,
    });
    assert.deepEqual(resolveArTargetIndex(pages, 2, 0), {
        target: 2,
        skippedRequestedNone: false,
    });
});

test('skips a requested NONE page to the nearest AR page instead of dropping out of AR', () => {
    const pages = [page('NONE'), page('BOOKARIA_MARKER'), page('NONE'), page('CUSTOM_MARKER')];
    assert.deepEqual(resolveArTargetIndex(pages, 0, 0), {
        target: 1,
        skippedRequestedNone: true,
    });
    assert.deepEqual(resolveArTargetIndex(pages, 2, 1), {
        target: 3,
        skippedRequestedNone: true,
    });
});

test('searches backward when no later page has an AR marker', () => {
    const pages = [page('BOOKARIA_MARKER'), page('NONE'), page('NONE')];
    assert.deepEqual(resolveArTargetIndex(pages, 2, 2), {
        target: 0,
        skippedRequestedNone: true,
    });
    assert.deepEqual(resolveArTargetIndex(pages, undefined, 2), {
        target: 0,
        skippedRequestedNone: false,
    });
});

test('returns -1 when no page in the book supports AR', () => {
    const pages = [page('NONE'), page('NONE')];
    assert.deepEqual(resolveArTargetIndex(pages, 0, 0), {
        target: -1,
        skippedRequestedNone: true,
    });
    assert.deepEqual(resolveArTargetIndex([], 0, 0), {
        target: -1,
        skippedRequestedNone: false,
    });
});
