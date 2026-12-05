import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { buildScene } from '../src/scene-core/buildScene.ts';
import { InteractionRunner } from '../src/scene-core/InteractionRunner.ts';
import { ReadingNavigation } from '../src/scene-core/ReadingNavigation.ts';
import { SceneObjectSchema } from '../src/shared/contracts/scene.schema.ts';

class AudioMock extends EventTarget {
    paused = true;
    ended = false;
    currentTime = 0;
    duration = 12;
    volume = 1;
    muted = false;
    loop = false;
    error = null;
    playCalls = 0;
    failNext = false;
    async play() {
        this.playCalls++;
        if (this.failNext) {
            this.failNext = false;
            throw new Error('NotAllowedError');
        }
        this.ended = false;
        this.paused = false;
        this.dispatchEvent(new Event('playing'));
    }
    pause() {
        this.paused = true;
        this.dispatchEvent(new Event('pause'));
    }
    load() {
        this.error = null;
    }
    removeAttribute() {}
}

function installDomMocks() {
    const keys = [
        'document',
        'fetch',
        'ImageBitmap',
        'createImageBitmap',
        'Audio',
        'HTMLAudioElement',
    ];
    const saved = new Map(keys.map((k) => [k, globalThis[k]]));
    const ctx = new Proxy(
        {
            measureText: (text) => ({ width: text.length * 16 }),
            getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
        },
        { get: (t, k) => t[k] ?? (() => {}) },
    );
    globalThis.document = {
        fonts: { load: async () => [], ready: Promise.resolve() },
        createElement: () => ({
            width: 640,
            height: 360,
            getContext: () => ctx,
        }),
    };
    globalThis.fetch = async () => new Response(new Uint8Array([1]));
    globalThis.ImageBitmap = class {
        width = 1;
        height = 1;
        close() {}
    };
    globalThis.createImageBitmap = async () => new ImageBitmap();
    globalThis.Audio = AudioMock;
    globalThis.HTMLAudioElement = AudioMock;
    return () => {
        for (const [k, v] of saved) {
            if (v === undefined) delete globalThis[k];
            else globalThis[k] = v;
        }
    };
}

test('ReadingNavigation cleans up off-canvas multi-touch pointers and applies 12px touch tap slop', () => {
    const savedWindow = globalThis.window;
    const savedDocument = globalThis.document;
    const winTarget = new EventTarget();
    const canvas = Object.assign(new EventTarget(), {
        style: {},
        clientHeight: 600,
        tabIndex: 0,
        focus() {},
        hasPointerCapture: () => false,
        setPointerCapture() {},
        releasePointerCapture() {},
        getBoundingClientRect: () => ({
            left: 0,
            top: 0,
            right: 400,
            bottom: 600,
            width: 400,
            height: 600,
        }),
    });
    const camera = new THREE.PerspectiveCamera();
    const fakeOrbit = {
        enabled: true,
        object: camera,
        target: new THREE.Vector3(),
        minDistance: 0.1,
        maxDistance: 10,
        mouseButtons: { LEFT: THREE.MOUSE.ROTATE },
        update() {},
        saveState() {},
        reset() {},
        dispose() {},
        getPolarAngle: () => 1,
        getAzimuthalAngle: () => 0,
    };
    globalThis.window = winTarget;
    globalThis.document = { querySelector: () => null };
    const taps = [];
    const nav = new ReadingNavigation(
        canvas,
        camera,
        fakeOrbit,
        (event) => taps.push([event.clientX, event.clientY]),
        () => {},
    );
    try {
        const makeEvent = (type, init) => Object.assign(new Event(type), init);
        // Two-finger pinch where the second finger lifts on window (not canvas).
        canvas.dispatchEvent(
            makeEvent('pointerdown', {
                pointerId: 1,
                pointerType: 'touch',
                button: 0,
                clientX: 100,
                clientY: 100,
            }),
        );
        canvas.dispatchEvent(
            makeEvent('pointerdown', {
                pointerId: 2,
                pointerType: 'touch',
                button: 0,
                clientX: 200,
                clientY: 100,
            }),
        );
        winTarget.dispatchEvent(
            makeEvent('pointerup', {
                pointerId: 2,
                pointerType: 'touch',
                button: 0,
                clientX: 220,
                clientY: 100,
            }),
        );
        winTarget.dispatchEvent(
            makeEvent('pointerup', {
                pointerId: 1,
                pointerType: 'touch',
                button: 0,
                clientX: 100,
                clientY: 100,
            }),
        );
        assert.equal(taps.length, 0, 'pinch release must not trigger a tap');

        // Next single touch tap with 8px finger jitter (within 12px touch slop) must work.
        canvas.dispatchEvent(
            makeEvent('pointerdown', {
                pointerId: 3,
                pointerType: 'touch',
                button: 0,
                clientX: 150,
                clientY: 150,
            }),
        );
        canvas.dispatchEvent(
            makeEvent('pointermove', {
                pointerId: 3,
                pointerType: 'touch',
                button: 0,
                clientX: 158,
                clientY: 150,
            }),
        );
        winTarget.dispatchEvent(
            makeEvent('pointerup', {
                pointerId: 3,
                pointerType: 'touch',
                button: 0,
                clientX: 158,
                clientY: 150,
            }),
        );
        assert.deepEqual(taps, [[158, 150]]);

        // Mouse drag of 8px (> 4px desktop slop) must not trigger a tap.
        canvas.dispatchEvent(
            makeEvent('pointerdown', {
                pointerId: 4,
                pointerType: 'mouse',
                button: 0,
                clientX: 150,
                clientY: 150,
            }),
        );
        canvas.dispatchEvent(
            makeEvent('pointermove', {
                pointerId: 4,
                pointerType: 'mouse',
                button: 0,
                clientX: 158,
                clientY: 150,
            }),
        );
        winTarget.dispatchEvent(
            makeEvent('pointerup', {
                pointerId: 4,
                pointerType: 'mouse',
                button: 0,
                clientX: 158,
                clientY: 150,
            }),
        );
        assert.equal(taps.length, 1);
    } finally {
        nav.dispose();
        globalThis.window = savedWindow;
        globalThis.document = savedDocument;
    }
});

test('pickTap prioritizes overlays and interactive nodes, rejects paper-occluded hits, and honors bubble/screen hit regions', async () => {
    const restore = installDomMocks();
    const assetId = '22222222-2222-4222-8222-222222222222';
    const links = [];
    let runtime;
    try {
        const decorative = SceneObjectSchema.parse({
            id: 'decor',
            type: 'text',
            text: 'Chữ trang trí',
            visible: true,
            transform: { position: [0, 0, 0.1] },
        });
        const interactive = SceneObjectSchema.parse({
            id: 'hotspot',
            type: 'hotspot',
            visible: true,
            transform: { position: [0, 0, 0.1] },
        });
        const audio = SceneObjectSchema.parse({
            id: 'audio-card',
            type: 'audio',
            audioKind: 'SFX',
            assetId,
            name: 'Nhạc thử',
            billboard: false,
            autoplay: false,
            visible: true,
            transform: { position: [0, 0, 0.1] },
        });
        const bubble = SceneObjectSchema.parse({
            id: 'bubble',
            type: 'text',
            text: 'Trang 1\nTrang 2',
            visible: true,
            transform: { position: [0, 0, 0.1] },
            presentation: {
                kind: 'bubble',
                title: 'Lời thoại',
                background: '#ffffff',
                pointer: 'bottom',
            },
        });
        const screen = SceneObjectSchema.parse({
            id: 'screen-card',
            type: 'text',
            text: 'Nội dung thẻ',
            visible: true,
            transform: { position: [0, 0, 0.1] },
            presentation: {
                kind: 'screen',
                title: 'Tiêu đề',
                background: '#ffffff',
                buttonLabel: 'Mở trang',
                buttonUrl: 'https://example.com/docs',
            },
        });
        runtime = await buildScene(
            {
                imageUrl: 'https://example.com/page.png',
                aspect: 1.4,
                settings: {},
                scene: {
                    schemaVersion: 1,
                    objects: [decorative, interactive, audio, bubble, screen],
                    interactions: [
                        {
                            id: 'tap-hotspot',
                            enabled: true,
                            trigger: { type: 'onTap', objectId: 'hotspot' },
                            actions: [{ type: 'wait', ms: 10 }],
                            onRetrigger: 'ignore',
                        },
                    ],
                },
            },
            {
                [assetId]: {
                    type: 'AUDIO',
                    url: 'https://example.com/audio.mp3',
                    meta: { durationSec: 12 },
                },
            },
            new AbortController().signal,
            {
                notice() {},
                link: (url) => links.push(url),
                log() {},
            },
        );
        const firstMesh = (root) => {
            let found = null;
            root.traverse((obj) => {
                if (!found && obj instanceof THREE.Mesh) found = obj;
            });
            return found;
        };
        const decorMesh = firstMesh(runtime.nodes.get('decor').root);
        const hotspotMesh = firstMesh(runtime.nodes.get('hotspot').root);
        const audioMesh = runtime.nodes.get('audio-card').root.getObjectByName('audio-card');
        const bubbleMesh = firstMesh(runtime.nodes.get('bubble').root);
        const paperMesh = runtime.group.getObjectByName('page-background');

        // Overlay audio card beats closer decorative text.
        assert.equal(
            runtime.pickTap([
                { object: decorMesh, distance: 1.0 },
                { object: audioMesh, distance: 2.0 },
            ])?.id,
            'audio-card',
        );

        // Interactive hotspot beats closer decorative text.
        assert.equal(
            runtime.pickTap([
                { object: decorMesh, distance: 1.0 },
                { object: hotspotMesh, distance: 1.5 },
            ])?.id,
            'hotspot',
        );

        // Non-overlay object behind opaque paper is blocked.
        assert.equal(
            runtime.pickTap([
                { object: paperMesh, distance: 1.0 },
                { object: hotspotMesh, distance: 1.5 },
            ]),
            null,
        );

        // Bubble transparent outer margin (uv.x = 0.01) falls through to hotspot behind it.
        assert.equal(
            runtime.pickTap([
                { object: bubbleMesh, distance: 0.8, uv: new THREE.Vector2(0.01, 0.5) },
                { object: hotspotMesh, distance: 1.2 },
            ])?.id,
            'hotspot',
        );

        // Screen card link only opens when tapping the button region, not top title area.
        runtime.tap('screen-card', { x: 0.5, y: 0.95 });
        assert.equal(links.length, 0);
        runtime.tap('screen-card', { x: 0.5, y: 0.15 });
        assert.deepEqual(links, ['https://example.com/docs']);
    } finally {
        runtime?.dispose();
        restore();
    }
});

test('retryMedia excludes tapped audio card from double-toggle and pausing settles waitForEnd', async () => {
    const restore = installDomMocks();
    const assetId = '33333333-3333-4333-8333-333333333333';
    let runtime;
    try {
        const audioSpec = SceneObjectSchema.parse({
            id: 'card',
            type: 'audio',
            audioKind: 'SFX',
            assetId,
            name: 'Nhạc',
            billboard: false,
            autoplay: true,
            visible: true,
            transform: { position: [0, 0, 0.1] },
        });
        runtime = await buildScene(
            {
                imageUrl: 'https://example.com/page.png',
                aspect: 1.4,
                settings: {},
                scene: {
                    schemaVersion: 1,
                    objects: [audioSpec],
                    interactions: [
                        {
                            id: 'wait-audio',
                            enabled: true,
                            trigger: { type: 'onMarkerFound' },
                            actions: [
                                {
                                    type: 'playAudio',
                                    assetId,
                                    loop: false,
                                    volume: 1,
                                    waitForEnd: true,
                                    delayMsSchema: 0,
                                },
                            ],
                            onRetrigger: 'restart',
                        },
                    ],
                },
            },
            {
                [assetId]: {
                    type: 'AUDIO',
                    url: 'https://example.com/audio.mp3',
                    meta: { durationSec: 12 },
                },
            },
            new AbortController().signal,
            { notice() {}, link() {}, log() {} },
        );
        const audio = runtime.nodes.get('card').audio;
        // Simulate autoplay blocked on start.
        audio.failNext = true;
        runtime.start();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(audio.paused, true);

        // Stage calls retryMedia(picked.id) then tap(picked.id): must play once, not double-toggle.
        runtime.retryMedia('card');
        runtime.tap('card');
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(audio.paused, false);

        // Start a waitForEnd rule, then pause the audio card via tap: the rule must settle promptly.
        const running = runtime.runner.run('wait-audio');
        await new Promise((r) => setTimeout(r, 10));
        runtime.tap('card');
        await running;
        assert.equal(audio.paused, true);
    } finally {
        runtime?.dispose();
        restore();
    }
});

test('InteractionRunner marks aborted runs as superseded on restart retrigger', async () => {
    const events = [];
    const rule = {
        id: 'restart-rule',
        enabled: true,
        trigger: { type: 'onPageEnter' },
        actions: [{ type: 'wait', ms: 40 }],
        onRetrigger: 'restart',
    };
    const runner = new InteractionRunner([rule], () => {});
    runner.onStep = (event) => events.push(event);
    try {
        const first = runner.run('restart-rule');
        await Promise.resolve();
        const second = runner.run('restart-rule');
        await Promise.all([first, second]);
        const cancelled = events.find((e) => e.state === 'cancelled');
        assert.ok(cancelled);
        assert.equal(cancelled.superseded, true);
        assert.ok(events.some((e) => e.state === 'done'));
    } finally {
        runner.dispose();
    }
});
