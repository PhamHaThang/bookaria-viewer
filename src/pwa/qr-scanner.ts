import { tokenPattern } from '../shared/api';
import { SlugSchema } from '../shared/contracts/common.schema';

interface NativeBarcodeDetector {
    detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface NativeBarcodeDetectorConstructor {
    new (options?: { formats?: string[] }): NativeBarcodeDetector;
    getSupportedFormats?: () => Promise<string[]>;
}

const POSITIVE_PAGE_RE = /^[1-9]\d*$/;
const SCAN_INTERVAL_MS = 160;
const MAX_CANVAS_WIDTH = 640;

/**
 * Parse a scanned QR payload into an internal Bookaria Viewer route path.
 * Accepts Bookaria published (`/b/:slug...`) and preview (`/preview/:token...`) URLs
 * and preserves `?mode=ar` when present. Returns `null` for non-Bookaria payloads.
 */
export function parseBookariaQrPath(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    let pathname: string;
    let searchParams: URLSearchParams;

    if (/^https?:\/\//i.test(trimmed)) {
        try {
            const parsed = new URL(trimmed);
            pathname = parsed.pathname;
            searchParams = parsed.searchParams;
        } catch {
            return null;
        }
    } else if (trimmed.startsWith('/')) {
        try {
            const parsed = new URL(trimmed, 'https://bookaria.local');
            pathname = parsed.pathname;
            searchParams = parsed.searchParams;
        } catch {
            return null;
        }
    } else {
        return null;
    }

    const segments = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    if (segments.length < 2) return null;

    const kind = segments[0];
    let normalizedPath: string | null = null;

    if (kind === 'b') {
        let slug: string;
        try {
            slug = decodeURIComponent(segments[1]);
        } catch {
            return null;
        }
        const parsedSlug = SlugSchema.safeParse(slug);
        if (!parsedSlug.success) return null;

        const rest = segments.slice(2);
        if (rest.length === 0) {
            normalizedPath = `/b/${parsedSlug.data}`;
        } else if (
            rest.length === 1 &&
            (rest[0] === 'read' || rest[0] === 'camera' || rest[0] === 'ar')
        ) {
            normalizedPath = `/b/${parsedSlug.data}/${rest[0]}`;
        } else if (rest.length === 2 && rest[0] === 'p' && POSITIVE_PAGE_RE.test(rest[1])) {
            normalizedPath = `/b/${parsedSlug.data}/p/${rest[1]}`;
        } else if (
            rest.length === 3 &&
            rest[0] === 'ar' &&
            rest[1] === 'p' &&
            POSITIVE_PAGE_RE.test(rest[2])
        ) {
            normalizedPath = `/b/${parsedSlug.data}/ar/p/${rest[2]}`;
        }
    } else if (kind === 'preview') {
        const token = segments[1];
        if (!tokenPattern.test(token)) return null;

        const rest = segments.slice(2);
        if (rest.length === 0) {
            normalizedPath = `/preview/${token}`;
        } else if (
            rest.length === 1 &&
            (rest[0] === 'read' || rest[0] === 'camera' || rest[0] === 'ar')
        ) {
            normalizedPath = `/preview/${token}/${rest[0]}`;
        } else if (rest.length === 2 && rest[0] === 'p' && POSITIVE_PAGE_RE.test(rest[1])) {
            normalizedPath = `/preview/${token}/p/${rest[1]}`;
        } else if (
            rest.length === 3 &&
            rest[0] === 'ar' &&
            rest[1] === 'p' &&
            POSITIVE_PAGE_RE.test(rest[2])
        ) {
            normalizedPath = `/preview/${token}/ar/p/${rest[2]}`;
        }
    }

    if (!normalizedPath) return null;
    return searchParams.get('mode') === 'ar' ? `${normalizedPath}?mode=ar` : normalizedPath;
}

type QrDecoder = (
    source: HTMLVideoElement | HTMLImageElement | ImageBitmap,
) => Promise<string | null>;

async function createQrDecoder(): Promise<QrDecoder> {
    const DetectorCtor = (globalThis as { BarcodeDetector?: NativeBarcodeDetectorConstructor })
        .BarcodeDetector;
    if (DetectorCtor) {
        try {
            const formats = DetectorCtor.getSupportedFormats
                ? await DetectorCtor.getSupportedFormats()
                : ['qr_code'];
            if (formats.includes('qr_code')) {
                const detector = new DetectorCtor({ formats: ['qr_code'] });
                return async (source) => {
                    try {
                        const codes = await detector.detect(source);
                        return codes.find((code) => code.rawValue)?.rawValue ?? null;
                    } catch {
                        return null;
                    }
                };
            }
        } catch {
            // Fall through to JS decoder.
        }
    }

    const { default: jsQR } = await import('jsqr');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    return async (source) => {
        if (!ctx) return null;
        const rawWidth =
            source instanceof HTMLVideoElement
                ? source.videoWidth
                : source instanceof HTMLImageElement
                  ? source.naturalWidth
                  : source.width;
        const rawHeight =
            source instanceof HTMLVideoElement
                ? source.videoHeight
                : source instanceof HTMLImageElement
                  ? source.naturalHeight
                  : source.height;
        if (!rawWidth || !rawHeight) return null;

        const scale = rawWidth > MAX_CANVAS_WIDTH ? MAX_CANVAS_WIDTH / rawWidth : 1;
        const width = Math.max(1, Math.round(rawWidth * scale));
        const height = Math.max(1, Math.round(rawHeight * scale));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        ctx.drawImage(source, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const result = jsQR(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });
        return result?.data ?? null;
    };
}

export interface QrScannerDialog {
    open(): void;
    close(): void;
}

export function createQrScannerDialog(options: {
    onScanPath: (path: string) => void;
}): QrScannerDialog {
    const dialog = document.getElementById('qr-scanner-dialog') as HTMLDialogElement | null;
    const video = document.getElementById('qr-video') as HTMLVideoElement | null;
    const frameOverlay = document.getElementById('qr-frame-overlay');
    const statusText = document.getElementById('qr-status');
    const errorBox = document.getElementById('qr-error');
    const retryBtn = document.getElementById('qr-retry') as HTMLButtonElement | null;
    const fileInput = document.getElementById('qr-file-input') as HTMLInputElement | null;

    let stream: MediaStream | null = null;
    let rafId = 0;
    let lastScanTime = 0;
    let scanning = false;
    let busyDecoding = false;
    let invalidNoticeTimer: ReturnType<typeof setTimeout> | null = null;
    let decoderPromise: Promise<QrDecoder> | null = null;

    const getDecoder = () => {
        if (!decoderPromise) decoderPromise = createQrDecoder();
        return decoderPromise;
    };

    const setStatus = (message: string) => {
        if (statusText) statusText.textContent = message;
    };

    const setError = (message: string | null) => {
        if (errorBox) {
            errorBox.textContent = message ?? '';
            errorBox.hidden = !message;
        }
        if (retryBtn) {
            retryBtn.hidden = !message;
        }
    };

    const stopCamera = () => {
        scanning = false;
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        if (invalidNoticeTimer) {
            clearTimeout(invalidNoticeTimer);
            invalidNoticeTimer = null;
        }
        if (stream) {
            for (const track of stream.getTracks()) track.stop();
            stream = null;
        }
        if (video) {
            video.pause();
            video.srcObject = null;
            video.hidden = true;
        }
        if (frameOverlay) frameOverlay.hidden = true;
    };

    const handleDetectedValue = (rawValue: string): boolean => {
        const path = parseBookariaQrPath(rawValue);
        if (path) {
            stopCamera();
            dialog?.close();
            options.onScanPath(path);
            return true;
        }
        setStatus('Mã QR này không phải liên kết sách Bookaria. Hãy hướng vào mã QR trên sách.');
        if (invalidNoticeTimer) clearTimeout(invalidNoticeTimer);
        invalidNoticeTimer = setTimeout(() => {
            if (scanning) setStatus('Đưa mã QR trên bìa sách vào khung để mở sách.');
        }, 2600);
        return false;
    };

    const scheduleLoop = () => {
        if (!scanning) return;
        rafId = requestAnimationFrame(async (now) => {
            if (!scanning || !video) return;
            if (!busyDecoding && now - lastScanTime >= SCAN_INTERVAL_MS && video.readyState >= 2) {
                busyDecoding = true;
                lastScanTime = now;
                try {
                    const decode = await getDecoder();
                    const rawValue = await decode(video);
                    if (scanning && rawValue && handleDetectedValue(rawValue)) {
                        busyDecoding = false;
                        return;
                    }
                } finally {
                    busyDecoding = false;
                }
            }
            scheduleLoop();
        });
    };

    const startCamera = async () => {
        stopCamera();
        setError(null);
        setStatus('Đang mở camera…');

        if (!navigator.mediaDevices?.getUserMedia) {
            setStatus('');
            setError(
                'Trình duyệt không hỗ trợ mở camera trực tiếp. Bạn có thể chọn ảnh mã QR từ thiết bị.',
            );
            return;
        }

        try {
            const media = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: 'environment' },
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                },
                audio: false,
            });

            if (!dialog?.open) {
                for (const track of media.getTracks()) track.stop();
                return;
            }

            stream = media;
            if (video) {
                video.srcObject = media;
                video.hidden = false;
                await video.play();
            }
            if (frameOverlay) frameOverlay.hidden = false;
            setStatus('Đưa mã QR trên bìa sách vào khung để mở sách.');
            scanning = true;
            lastScanTime = 0;
            // Warm up decoder in background while video renders.
            void getDecoder();
            scheduleLoop();
        } catch (error) {
            stopCamera();
            setStatus('');
            const name = error instanceof DOMException ? error.name : '';
            if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
                setError(
                    'Camera chưa được cho phép. Hãy cấp quyền Camera trong trình duyệt hoặc chọn ảnh mã QR.',
                );
            } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
                setError(
                    'Không tìm thấy camera trên thiết bị này. Bạn có thể chọn ảnh chứa mã QR.',
                );
            } else {
                setError('Chưa mở được camera. Hãy thử lại hoặc chọn ảnh mã QR từ thiết bị.');
            }
        }
    };

    const decodeImageFile = async (file: File) => {
        setError(null);
        setStatus('Đang đọc mã QR từ ảnh…');
        let bitmap: ImageBitmap | null = null;
        try {
            const decode = await getDecoder();
            let rawValue: string | null = null;
            if (typeof createImageBitmap === 'function') {
                bitmap = await createImageBitmap(file);
                rawValue = await decode(bitmap);
            } else {
                const url = URL.createObjectURL(file);
                try {
                    const img = new Image();
                    await new Promise<void>((resolve, reject) => {
                        img.onload = () => resolve();
                        img.onerror = () => reject(new Error('Image load failed'));
                        img.src = url;
                    });
                    rawValue = await decode(img);
                } finally {
                    URL.revokeObjectURL(url);
                }
            }
            if (!rawValue) {
                setStatus('Không tìm thấy mã QR trong ảnh vừa chọn. Hãy thử ảnh rõ hơn.');
                return;
            }
            handleDetectedValue(rawValue);
        } catch {
            setStatus('Không đọc được ảnh vừa chọn. Hãy thử ảnh khác.');
        } finally {
            bitmap?.close();
        }
    };

    retryBtn?.addEventListener('click', () => {
        void startCamera();
    });

    fileInput?.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (file) void decodeImageFile(file);
    });

    dialog?.addEventListener('close', () => {
        stopCamera();
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden && dialog?.open) {
            stopCamera();
            dialog.close();
        }
    });

    window.addEventListener('pagehide', () => {
        stopCamera();
    });

    return {
        open() {
            if (!dialog) return;
            if (!dialog.open) dialog.showModal();
            void startCamera();
        },
        close() {
            stopCamera();
            dialog?.close();
        },
    };
}
