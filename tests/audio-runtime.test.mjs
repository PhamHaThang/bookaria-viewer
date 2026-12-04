import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { buildScene } from '../src/scene-core/buildScene.ts';
import { SceneObjectSchema } from '../src/shared/contracts/scene.schema.ts';

class AudioMock extends EventTarget {
    paused = true;
    ended = false;
    currentTime = 0;
    duration = 30;
    error = null;
    playCalls = 0;
    failure = false;
    async play() {
        this.playCalls++;
        if (this.failure) throw Error('blocked');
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
test('Viewer audio card toggles, resumes, faces the camera, handles blocked media and stops on leave/dispose', async () => {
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
        { measureText: (text) => ({ width: text.length * 16 }) },
        { get: (t, k) => t[k] ?? (() => {}) },
    );
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    globalThis.fetch = async () => new Response(new Uint8Array([1]));
    globalThis.ImageBitmap = class {
        width = 1;
        height = 1;
        close() {}
    };
    globalThis.createImageBitmap = async () => new ImageBitmap();
    globalThis.Audio = AudioMock;
    globalThis.HTMLAudioElement = AudioMock;
    let runtime;
    try {
        const assetId = '11111111-1111-4111-8111-111111111111',
            notices = [];
        const spec = SceneObjectSchema.parse({
            id: 'audio',
            type: 'audio',
            audioKind: 'SFX',
            assetId,
            name: 'Âm thanh thử',
            billboard: false,
            autoplay: false,
            visible: true,
            transform: { position: [0.2, 0.1, 0.3] },
        });
        runtime = await buildScene(
            {
                imageUrl: 'https://example.com/page.png',
                aspect: 1.4,
                settings: {},
                scene: {
                    schemaVersion: 1,
                    objects: [spec],
                    interactions: [
                        {
                            id: 'leave-audio',
                            enabled: true,
                            trigger: { type: 'onPageLeave' },
                            actions: [
                                {
                                    type: 'playAudio',
                                    assetId,
                                    loop: false,
                                    volume: 0.5,
                                    delayMsSchema: 0,
                                },
                            ],
                            onRetrigger: 'ignore',
                        },
                    ],
                },
            },
            {
                [assetId]: {
                    type: 'AUDIO',
                    url: 'https://example.com/audio.mp3',
                    meta: { durationSec: 30 },
                },
            },
            new AbortController().signal,
            { notice: (m) => notices.push(m), link() {}, log() {} },
        );
        const node = runtime.nodes.get('audio'),
            audio = node.audio;
        assert.ok(node.root.getObjectByName('audio-card'));
        runtime.start();
        assert.equal(audio.playCalls, 0);
        runtime.tap('audio');
        await Promise.resolve();
        assert.equal(audio.paused, false);
        audio.currentTime = 8;
        runtime.tap('audio');
        assert.equal(audio.paused, true);
        assert.equal(audio.currentTime, 8);
        runtime.tap('audio', { x: 72 / 768, y: 1 - 273 / 360 });
        await Promise.resolve();
        assert.equal(audio.paused, false);
        assert.equal(audio.currentTime, 8);
        const camera = new PerspectiveCamera(40, 1, 0.01, 100);
        camera.up.set(0, 0, 1);
        for (const position of [
            [1, -2, 3],
            [-2, 1, 2],
        ]) {
            camera.position.fromArray(position);
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld();
            runtime.update(0.016, camera);
            runtime.group.updateMatrixWorld(true);
            const normal = new Vector3(0, 0, 1).transformDirection(
                node.root.getObjectByName('audio-card').matrixWorld,
            );
            assert.ok(
                normal.dot(new Vector3(0, 0, 1).applyQuaternion(camera.quaternion)) > 0.999999,
            );
        }
        runtime.mute(true);
        assert.equal(audio.muted, true);
        runtime.mute(false);
        assert.equal(audio.muted, false);
        runtime.tap('audio');
        audio.failure = true;
        runtime.tap('audio');
        await new Promise((r) => setImmediate(r));
        assert.equal(notices.length, 1);
        audio.failure = false;
        runtime.retryMedia();
        await Promise.resolve();
        assert.equal(audio.paused, false);
        audio.pause();
        await runtime.runner.fire({ type: 'onPageLeave' });
        assert.equal(audio.paused, false, 'playAudio actions should drive the card player');
        await runtime.leave();
        assert.equal(audio.paused, true);
        assert.equal(audio.currentTime, 0);
        node.root.visible = false;
        const calls = audio.playCalls;
        runtime.tap('audio');
        assert.equal(audio.playCalls, calls);
        runtime.dispose();
        runtime.tap('audio');
        assert.equal(audio.playCalls, calls);
        assert.equal(runtime.group.children.length, 0);
        const hidden = SceneObjectSchema.parse({
            ...spec,
            visible: false,
            autoplay: true,
        });
        runtime = await buildScene(
            {
                imageUrl: 'https://example.com/page.png',
                aspect: 1.4,
                settings: {},
                scene: { schemaVersion: 1, objects: [hidden], interactions: [] },
            },
            {
                [assetId]: { type: 'AUDIO', url: 'https://example.com/audio.mp3', meta: {} },
            },
            new AbortController().signal,
            { notice() {}, link() {}, log() {} },
        );
        const hiddenNode = runtime.nodes.get('audio');
        assert.equal(hiddenNode.root.visible, false);
        runtime.start();
        await Promise.resolve();
        assert.equal(
            hiddenNode.audio.paused,
            false,
            'hiding a card must not mute background playback',
        );
        const attempts = hiddenNode.audio.playCalls;
        runtime.tap('audio');
        assert.equal(hiddenNode.audio.playCalls, attempts, 'hidden players cannot be clicked');
        await runtime.leave();
        assert.equal(hiddenNode.audio.paused, true);
    } finally {
        runtime?.dispose();
        for (const [k, v] of saved) {
            if (v === undefined) delete globalThis[k];
            else globalThis[k] = v;
        }
    }
});

test('interactive playAudio replaces conflicting foreground audio, ducks BGM, respects interrupt modes, waits for ended, and isolates SFX on suspend', async () => {
    const keys = [
        'document',
        'fetch',
        'ImageBitmap',
        'createImageBitmap',
        'Audio',
        'HTMLAudioElement',
    ];
    const saved = new Map(keys.map((k) => [k, globalThis[k]]));
    const created = new Map();
    class TrackedAudio extends AudioMock {
        volume = 1;
        loop = false;
        src = '';
        set srcValue(value) {
            this.src = value;
        }
    }
    class IndexedAudio extends TrackedAudio {
        constructor() {
            super();
            queueMicrotask(() => {
                if (this.src) created.set(this.src, this);
            });
        }
        async play() {
            if (this.src) created.set(this.src, this);
            return super.play();
        }
    }
    const ctx = new Proxy(
        { measureText: (text) => ({ width: text.length * 16 }) },
        { get: (t, k) => t[k] ?? (() => {}) },
    );
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
    globalThis.fetch = async () => new Response(new Uint8Array([1]));
    globalThis.ImageBitmap = class {
        width = 1;
        height = 1;
        close() {}
    };
    globalThis.createImageBitmap = async () => new ImageBitmap();
    globalThis.Audio = IndexedAudio;
    globalThis.HTMLAudioElement = IndexedAudio;
    let runtime;
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    try {
        const bgId = '11111111-1111-4111-8111-111111111111';
        const narrationId = '22222222-2222-4222-8222-222222222222';
        const voiceA = '33333333-3333-4333-8333-333333333333';
        const voiceB = '44444444-4444-4444-8444-444444444444';
        const overlaySfx = '55555555-5555-4555-8555-555555555555';
        const voiceCardBId = '66666666-6666-4666-8666-666666666666';
        const sfxCardId = '77777777-7777-4777-8777-777777777777';
        const notices = [];
        const logs = [];
        const hotspots = ['spotA', 'spotB', 'spotOverlay', 'spotAll', 'spotNarr'].map((id) =>
            SceneObjectSchema.parse({
                id,
                type: 'hotspot',
                name: id,
                visible: true,
                transform: { position: [0, 0, 0.1] },
            }),
        );
        const voiceCard = SceneObjectSchema.parse({
            id: 'cardVoice',
            type: 'audio',
            audioKind: 'VOICE',
            assetId: voiceCardBId,
            name: 'Giọng đọc',
            autoplay: false,
            visible: true,
            transform: { position: [0.2, 0.1, 0.2] },
        });
        const sfxCard = SceneObjectSchema.parse({
            id: 'cardSfx',
            type: 'audio',
            audioKind: 'SFX',
            assetId: sfxCardId,
            name: 'Tiếng chuông',
            autoplay: false,
            visible: true,
            transform: { position: [-0.2, 0.1, 0.2] },
        });
        const rewardTarget = SceneObjectSchema.parse({
            id: 'rewardBox',
            type: 'hotspot',
            name: 'Phần thưởng',
            visible: false,
            transform: { position: [0, 0.2, 0.1] },
        });
        runtime = await buildScene(
            {
                imageUrl: 'https://example.com/page.png',
                aspect: 1.4,
                settings: { backgroundAudioAssetId: bgId, narrationAssetId: narrationId },
                scene: {
                    schemaVersion: 1,
                    objects: [...hotspots, voiceCard, sfxCard, rewardTarget],
                    interactions: [
                        {
                            id: 'ruleA',
                            enabled: true,
                            trigger: { type: 'onTap', objectId: 'spotA' },
                            onRetrigger: 'ignore',
                            actions: [
                                {
                                    type: 'playAudio',
                                    assetId: voiceA,
                                    loop: false,
                                    volume: 1,
                                    waitForEnd: true,
                                    delayMsSchema: 0,
                                },
                                {
                                    type: 'setVisible',
                                    objectId: 'rewardBox',
                                    value: true,
                                    durationMs: 0,
                                    delayMsSchema: 0,
                                },
                            ],
                        },
                        {
                            id: 'ruleB',
                            enabled: true,
                            trigger: { type: 'onTap', objectId: 'spotB' },
                            onRetrigger: 'ignore',
                            actions: [
                                {
                                    type: 'playAudio',
                                    assetId: voiceB,
                                    loop: false,
                                    volume: 0.9,
                                    delayMsSchema: 0,
                                },
                            ],
                        },
                        {
                            id: 'ruleOverlay',
                            enabled: true,
                            trigger: { type: 'onTap', objectId: 'spotOverlay' },
                            onRetrigger: 'ignore',
                            actions: [
                                {
                                    type: 'playAudio',
                                    assetId: overlaySfx,
                                    loop: false,
                                    volume: 0.7,
                                    interrupt: 'none',
                                    delayMsSchema: 0,
                                },
                            ],
                        },
                        {
                            id: 'ruleAll',
                            enabled: true,
                            trigger: { type: 'onTap', objectId: 'spotAll' },
                            onRetrigger: 'ignore',
                            actions: [
                                {
                                    type: 'playAudio',
                                    assetId: voiceB,
                                    loop: false,
                                    volume: 1,
                                    interrupt: 'all',
                                    delayMsSchema: 0,
                                },
                            ],
                        },
                        {
                            id: 'ruleNarr',
                            enabled: true,
                            trigger: { type: 'onTap', objectId: 'spotNarr' },
                            onRetrigger: 'ignore',
                            actions: [
                                {
                                    type: 'playAudio',
                                    assetId: narrationId,
                                    loop: false,
                                    volume: 1,
                                    delayMsSchema: 0,
                                },
                            ],
                        },
                    ],
                },
            },
            {
                [bgId]: { type: 'AUDIO', url: 'https://example.com/bg.mp3', meta: {} },
                [narrationId]: { type: 'AUDIO', url: 'https://example.com/narr.mp3', meta: {} },
                [voiceA]: { type: 'AUDIO', url: 'https://example.com/a.mp3', meta: {} },
                [voiceB]: { type: 'AUDIO', url: 'https://example.com/b.mp3', meta: {} },
                [overlaySfx]: { type: 'AUDIO', url: 'https://example.com/sfx.mp3', meta: {} },
                [voiceCardBId]: { type: 'AUDIO', url: 'https://example.com/cardv.mp3', meta: {} },
                [sfxCardId]: { type: 'AUDIO', url: 'https://example.com/cardsfx.mp3', meta: {} },
            },
            new AbortController().signal,
            { notice: (m) => notices.push(m), link() {}, log: (t) => logs.push(t) },
        );

        runtime.start();
        await flush();
        const bgEl = created.get('https://example.com/bg.mp3');
        const narrEl = created.get('https://example.com/narr.mp3');
        assert.equal(bgEl.paused, false);
        assert.equal(narrEl.paused, false);
        assert.ok(bgEl.volume < 0.5, 'BGM should duck while narration is playing');

        // Overlay SFX must not stop narration or BGM.
        runtime.tap('spotOverlay');
        await flush();
        const overlayEl = created.get('https://example.com/sfx.mp3');
        assert.equal(overlayEl.paused, false);
        assert.equal(narrEl.paused, false);
        assert.equal(bgEl.paused, false);

        // Tapping spotA stops narration, ducks BGM, and ignores double tap while waiting for ended.
        narrEl.currentTime = 5;
        runtime.tap('spotA');
        await flush();
        const aEl = created.get('https://example.com/a.mp3');
        assert.equal(aEl.paused, false);
        assert.equal(narrEl.paused, true);
        assert.equal(narrEl.currentTime, 0);
        assert.equal(bgEl.paused, false);
        assert.ok(bgEl.volume < 0.5);
        const aPlayCount = aEl.playCalls;
        runtime.tap('spotA');
        await flush();
        assert.equal(
            aEl.playCalls,
            aPlayCount,
            'waitForEnd + ignore avoids cutting off active play',
        );
        assert.equal(runtime.nodes.get('rewardBox').root.visible, false);

        // Interrupting spotA with spotB stops spotA, cancels ruleA reward cleanly without error notice, and keeps BGM ducked.
        aEl.currentTime = 4;
        runtime.tap('spotB');
        await flush();
        const bEl = created.get('https://example.com/b.mp3');
        assert.equal(aEl.paused, true);
        assert.equal(aEl.currentTime, 0);
        assert.equal(bEl.paused, false);
        assert.equal(runtime.nodes.get('rewardBox').root.visible, false);
        assert.deepEqual(notices, []);

        // Ending bEl restores BGM volume to 1.
        bEl.ended = true;
        bEl.paused = true;
        bEl.dispatchEvent(new Event('ended'));
        await flush();
        assert.equal(bgEl.volume, 1);

        // Running spotA again and finishing it triggers the follow-up step.
        runtime.tap('spotA');
        await flush();
        aEl.ended = true;
        aEl.paused = true;
        aEl.dispatchEvent(new Event('ended'));
        await flush();
        assert.equal(runtime.nodes.get('rewardBox').root.visible, true);

        // Replaying narrationAssetId via playAudio reuses the narration element (no duplicate player).
        const narrPlayBefore = narrEl.playCalls;
        runtime.tap('spotNarr');
        await flush();
        assert.equal(narrEl.playCalls, narrPlayBefore + 1);
        assert.equal(narrEl.paused, false);

        // Audio cards: VOICE card interrupts narration; SFX card overlays and does not resume after suspend.
        runtime.tap('cardVoice');
        await flush();
        const voiceCardEl = runtime.nodes.get('cardVoice').audio;
        const sfxCardEl = runtime.nodes.get('cardSfx').audio;
        assert.equal(narrEl.paused, true);
        assert.equal(voiceCardEl.paused, false);
        runtime.tap('cardSfx');
        await flush();
        assert.equal(sfxCardEl.paused, false);
        assert.equal(voiceCardEl.paused, false);
        runtime.suspend();
        runtime.resume();
        await flush();
        assert.equal(voiceCardEl.paused, false);
        assert.equal(
            sfxCardEl.paused,
            true,
            'short SFX should not resume partially after AR tracking loss',
        );

        // interrupt: 'all' stops BGM as well.
        runtime.tap('spotAll');
        await flush();
        assert.equal(bgEl.paused, true);
        assert.equal(voiceCardEl.paused, true);
        assert.equal(bEl.paused, false);
    } finally {
        runtime?.dispose();
        for (const [k, v] of saved) {
            if (v === undefined) delete globalThis[k];
            else globalThis[k] = v;
        }
    }
});
