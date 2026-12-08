import {
    ArrowUpRight,
    BookOpen,
    Check,
    createElement,
    RefreshCw,
    ScanLine,
    Search,
    WifiOff,
    X,
} from 'lucide';
import { loadPublicBooks } from '../shared/api';
import type { PublicBookCard } from '../shared/contracts/api/public.schema';
import { loadBookshelf, type ShelfBook } from './bookshelf';

export interface DiscoverUI {
    open(): void;
    refresh(): void;
    dispose(): void;
}

const BOOK_TOPICS = [
    'Khoa học tự nhiên',
    'Toán học',
    'Công nghệ & lập trình',
    'Ngôn ngữ & ngoại ngữ',
    'Văn học & truyện kể',
    'Lịch sử',
    'Địa lý',
    'Văn hóa & di sản',
    'Thiên nhiên & môi trường',
    'Động vật & thực vật',
    'Nghệ thuật & sáng tạo',
    'Âm nhạc',
    'Sức khỏe & cơ thể',
    'Kỹ năng sống',
    'Cảm xúc & các mối quan hệ',
    'Nghề nghiệp',
    'Du lịch & khám phá',
    'Thể thao & vận động',
    'Kinh doanh & tài chính',
    'Ẩm thực & đời sống',
] as const;

const BOOK_LANGUAGES = [
    { value: 'vi', label: 'Tiếng Việt' },
    { value: 'en', label: 'Tiếng Anh' },
    { value: 'zh', label: 'Tiếng Trung' },
    { value: 'ja', label: 'Tiếng Nhật' },
    { value: 'ko', label: 'Tiếng Hàn' },
    { value: 'fr', label: 'Tiếng Pháp' },
    { value: 'de', label: 'Tiếng Đức' },
    { value: 'es', label: 'Tiếng Tây Ban Nha' },
] as const;

const LANGUAGE_LABELS: Record<string, string> = Object.fromEntries(
    BOOK_LANGUAGES.map((item) => [item.value, item.label]),
);

function formatLanguage(code: string): string {
    const base = code.split('-')[0].toLowerCase();
    return LANGUAGE_LABELS[code] ?? LANGUAGE_LABELS[base] ?? code;
}

function formatAgeLabel(ageMin: number | null, ageMax: number | null): string | null {
    if (ageMin !== null && ageMax !== null) {
        return ageMin === ageMax ? `${ageMin} tuổi` : `${ageMin}–${ageMax} tuổi`;
    }
    if (ageMin !== null) return `Từ ${ageMin} tuổi`;
    if (ageMax !== null) return `Đến ${ageMax} tuổi`;
    return null;
}

function shelfToCard(book: ShelfBook): PublicBookCard {
    return {
        slug: book.slug,
        title: book.title,
        coverUrl: book.coverUrl,
        author: { id: book.slug, displayName: book.author },
        language: book.language,
        ageMin: book.ageMin,
        ageMax: book.ageMax,
        arPageCount: book.arPageCount,
    };
}

function createSkeletonCard(): HTMLElement {
    const li = document.createElement('li');
    li.className = 'min-w-0 rounded-2xl border border-reader-line bg-reader-surface';

    const stage = document.createElement('div');
    stage.className =
        'grid aspect-[1.16] place-items-center rounded-t-[15px] bg-reader-hover/70 p-4';
    const cover = document.createElement('div');
    cover.className = 'aspect-[3/4] h-full rounded-md bg-reader-line/70 motion-safe:animate-pulse';
    stage.append(cover);

    const info = document.createElement('div');
    info.className = 'flex flex-col gap-2 p-3 sm:p-4';
    const line1 = document.createElement('div');
    line1.className = 'h-5 w-4/5 rounded-md bg-reader-hover motion-safe:animate-pulse';
    const line2 = document.createElement('div');
    line2.className = 'h-4 w-1/2 rounded-md bg-reader-hover motion-safe:animate-pulse';
    const line3 = document.createElement('div');
    line3.className = 'mt-1 h-3.5 w-2/3 rounded-md bg-reader-hover motion-safe:animate-pulse';
    info.append(line1, line2, line3);

    li.append(stage, info);
    return li;
}

function createDiscoverCard(
    book: PublicBookCard,
    savedOffline: boolean,
    onOpenBook: (slug: string) => void,
): HTMLElement {
    const li = document.createElement('li');
    li.className =
        'group/book relative flex min-w-0 flex-col rounded-2xl border border-reader-line bg-reader-surface transition-colors duration-200 focus-within:border-reader-control-line hover:border-reader-control-line';

    const stage = document.createElement('div');
    stage.className =
        'relative grid aspect-[1.16] min-w-0 place-items-center rounded-t-[15px] bg-reader-hover/70';

    const coverWrap = document.createElement('div');
    coverWrap.className =
        'absolute inset-x-[18%] inset-y-[8%] flex items-center justify-center min-[601px]:inset-x-[22%]';

    const fallback = document.createElement('div');
    fallback.className =
        'grid aspect-[3/4] h-full place-items-center rounded-sm border border-reader-line bg-reader-surface px-3 shadow-[0_8px_18px_-5px_rgba(0,0,0,0.22)]';
    const fallbackSymbol = document.createElement('img');
    fallbackSymbol.src = '/brand/bookaria-symbol.svg';
    fallbackSymbol.alt = '';
    fallbackSymbol.width = 56;
    fallbackSymbol.height = 29;
    fallbackSymbol.className = 'h-auto w-12 object-contain opacity-65 dark:invert';
    fallback.append(fallbackSymbol);

    if (book.coverUrl) {
        const img = document.createElement('img');
        img.src = book.coverUrl;
        img.alt = `Bìa sách ${book.title}`;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.className =
            'block size-auto max-h-full max-w-full shrink-0 rounded-sm bg-transparent shadow-[0_8px_18px_-5px_rgba(0,0,0,0.35)] motion-safe:transition-transform motion-safe:duration-250 motion-safe:ease-out motion-safe:group-hover/book:-translate-y-1 motion-safe:group-focus-within/book:-translate-y-1';
        img.addEventListener(
            'error',
            () => {
                img.replaceWith(fallback);
            },
            { once: true },
        );
        coverWrap.append(img);
    } else {
        coverWrap.append(fallback);
    }
    stage.append(coverWrap);

    if (savedOffline) {
        const badge = document.createElement('span');
        badge.className =
            'pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs [&_svg]:size-3';
        badge.append(
            createElement(Check, { 'aria-hidden': 'true' }),
            document.createTextNode('Ngoại tuyến'),
        );
        stage.append(badge);
    }

    const info = document.createElement('div');
    info.className =
        'flex min-w-0 flex-1 flex-col items-start gap-1 p-2.5 min-[420px]:p-3 min-[601px]:p-4';

    const heading = document.createElement('h2');
    heading.className = 'm-0 w-full text-sm leading-snug font-semibold min-[601px]:text-base';

    const link = document.createElement('a');
    link.href = `/b/${encodeURIComponent(book.slug)}`;
    link.className =
        'flex items-start justify-between gap-1.5 text-inherit no-underline outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:outline-2 focus-visible:after:outline-offset-3 focus-visible:after:outline-reader-ink';
    link.setAttribute('aria-label', `Mở sách ${book.title}`);
    link.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
            return;
        event.preventDefault();
        onOpenBook(book.slug);
    });

    const titleText = document.createElement('span');
    titleText.className = 'line-clamp-2 wrap-anywhere';
    titleText.textContent = book.title;

    const arrow = createElement(ArrowUpRight, {
        'aria-hidden': 'true',
        class: 'mt-0.5 size-4 shrink-0 text-reader-muted motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover/book:translate-x-0.5 motion-safe:group-hover/book:-translate-y-0.5',
    });

    link.append(titleText, arrow);
    heading.append(link);

    const author = document.createElement('p');
    author.className = 'max-w-full truncate text-xs text-reader-muted min-[601px]:text-[13px]';
    author.textContent = book.author.displayName;

    const meta = document.createElement('div');
    meta.className =
        'mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-1.5 text-[11px] text-reader-muted min-[480px]:gap-x-2.5 min-[480px]:text-xs';

    if (book.arPageCount > 0) {
        const ar = document.createElement('span');
        ar.className = 'inline-flex items-center gap-1 [&_svg]:size-3.5';
        ar.append(
            createElement(ScanLine, { 'aria-hidden': 'true' }),
            document.createTextNode(`${book.arPageCount.toLocaleString('vi-VN')} trang AR`),
        );
        meta.append(ar);
    }

    const lang = document.createElement('span');
    lang.textContent = formatLanguage(book.language);
    meta.append(lang);

    const ageLabel = formatAgeLabel(book.ageMin, book.ageMax);
    if (ageLabel) {
        const age = document.createElement('span');
        age.textContent = ageLabel;
        meta.append(age);
    }

    info.append(heading, author, meta);
    li.append(stage, info);
    return li;
}

export function createDiscoverUI(options: {
    onOpenBook: (slug: string) => void;
    onScanQr: () => void;
}): DiscoverUI {
    const emptyEntry = document.getElementById('empty-entry');
    const homeBrand = document.getElementById('home-brand') as HTMLButtonElement | null;
    const scanQrBtn = document.getElementById('home-scan-qr') as HTMLButtonElement | null;
    const searchForm = document.getElementById('home-search-form') as HTMLFormElement | null;
    const searchInput = document.getElementById('home-search-input') as HTMLInputElement | null;
    const searchClear = document.getElementById('home-search-clear') as HTMLButtonElement | null;
    const searchIcon = document.getElementById('home-search-icon');
    const sortSelect = document.getElementById('home-sort') as HTMLSelectElement | null;
    const filterBtn = document.getElementById('home-filter-btn') as HTMLButtonElement | null;
    const filterLabel = document.getElementById('home-filter-label');
    const activeFiltersRow = document.getElementById('home-active-filters');
    const filterDialog = document.getElementById('home-filter-dialog') as HTMLDialogElement | null;
    const filterForm = document.getElementById('home-filter-form') as HTMLFormElement | null;
    const filterTopic = document.getElementById('home-filter-topic') as HTMLSelectElement | null;
    const filterLanguage = document.getElementById(
        'home-filter-language',
    ) as HTMLSelectElement | null;
    const filterAge = document.getElementById('home-filter-age') as HTMLInputElement | null;
    const filterReset = document.getElementById('home-filter-reset') as HTMLButtonElement | null;
    const tabAll = document.getElementById('home-tab-all') as HTMLButtonElement | null;
    const tabOffline = document.getElementById('home-tab-offline') as HTMLButtonElement | null;
    const offlineBanner = document.getElementById('home-offline-banner');
    const resultsSummary = document.getElementById('home-results-summary');
    const grid = document.getElementById('home-books-grid');
    const emptyState = document.getElementById('home-books-empty');
    const emptyTitle = document.getElementById('home-empty-title');
    const emptyMessage = document.getElementById('home-empty-message');
    const emptyAction = document.getElementById('home-empty-action') as HTMLButtonElement | null;
    const emptyIcon = document.getElementById('home-empty-icon');
    const loadMoreBtn = document.getElementById('home-load-more') as HTMLButtonElement | null;

    if (searchIcon) {
        searchIcon.replaceChildren(createElement(Search, { 'aria-hidden': 'true' }));
    }
    if (searchClear) {
        searchClear.replaceChildren(createElement(X, { 'aria-hidden': 'true' }));
    }
    if (emptyIcon) {
        emptyIcon.replaceChildren(createElement(BookOpen, { 'aria-hidden': 'true' }));
    }
    if (offlineBanner) {
        offlineBanner.replaceChildren(
            createElement(WifiOff, { 'aria-hidden': 'true' }),
            document.createTextNode(
                'Đang ngoại tuyến — các sách có nhãn Ngoại tuyến vẫn mở đọc đầy đủ.',
            ),
        );
    }

    if (filterTopic && filterTopic.options.length <= 1) {
        for (const topic of BOOK_TOPICS) {
            const option = document.createElement('option');
            option.value = topic;
            option.textContent = topic;
            filterTopic.append(option);
        }
    }
    if (filterLanguage && filterLanguage.options.length <= 1) {
        for (const item of BOOK_LANGUAGES) {
            const option = document.createElement('option');
            option.value = item.value;
            option.textContent = item.label;
            filterLanguage.append(option);
        }
    }

    let scope: 'all' | 'offline' = 'all';
    let queryText = '';
    let selectedTopic = '';
    let selectedLanguage = '';
    let selectedAge: number | undefined;
    let sort: 'newest' | 'popular' = 'newest';
    let currentPage = 1;
    let totalPages = 1;
    let totalCount = 0;
    let catalogBooks: PublicBookCard[] = [];
    let abortController: AbortController | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let activeOnHome = false;

    const getOfflineBooks = () => loadBookshelf().filter((book) => book.savedOffline);

    const activeFilterChips = () => {
        const chips: Array<{ key: 'topic' | 'language' | 'age'; label: string }> = [];
        if (selectedTopic) chips.push({ key: 'topic', label: selectedTopic });
        if (selectedLanguage)
            chips.push({ key: 'language', label: formatLanguage(selectedLanguage) });
        if (selectedAge !== undefined) chips.push({ key: 'age', label: `${selectedAge} tuổi` });
        return chips;
    };

    const syncFilterUI = () => {
        const chips = scope === 'all' ? activeFilterChips() : [];
        if (filterBtn) {
            filterBtn.hidden = scope === 'offline';
        }
        if (filterLabel) {
            filterLabel.textContent = chips.length > 0 ? `Bộ lọc (${chips.length})` : 'Bộ lọc';
        }
        if (!activeFiltersRow) return;
        if (chips.length === 0) {
            activeFiltersRow.hidden = true;
            activeFiltersRow.replaceChildren();
            return;
        }

        const nodes: HTMLElement[] = chips.map((chip) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className =
                'reader-button min-h-8 gap-1.5 border-reader-line bg-reader-surface px-3 py-1 text-xs [&_svg]:size-3.5';
            btn.setAttribute('aria-label', `Bỏ bộ lọc ${chip.label}`);
            btn.append(
                document.createTextNode(chip.label),
                createElement(X, { 'aria-hidden': 'true' }),
            );
            btn.addEventListener('click', () => {
                if (chip.key === 'topic') selectedTopic = '';
                else if (chip.key === 'language') selectedLanguage = '';
                else if (chip.key === 'age') selectedAge = undefined;
                void fetchCatalog(1, false);
            });
            return btn;
        });

        if (chips.length > 1 || queryText) {
            const clearAll = document.createElement('button');
            clearAll.type = 'button';
            clearAll.className = 'reader-button min-h-8 px-2.5 py-1 text-xs text-reader-muted';
            clearAll.textContent = 'Xóa bộ lọc';
            clearAll.addEventListener('click', () => {
                selectedTopic = '';
                selectedLanguage = '';
                selectedAge = undefined;
                queryText = '';
                if (searchInput) searchInput.value = '';
                void fetchCatalog(1, false);
            });
            nodes.push(clearAll);
        }

        activeFiltersRow.replaceChildren(...nodes);
        activeFiltersRow.hidden = false;
    };

    const syncOnlineAndTabs = () => {
        if (offlineBanner) {
            offlineBanner.hidden = navigator.onLine !== false;
        }
        const offlineCount = getOfflineBooks().length;
        if (tabOffline) {
            tabOffline.hidden = offlineCount === 0 && scope !== 'offline';
            tabOffline.textContent =
                offlineCount > 0 ? `Ngoại tuyến (${offlineCount})` : 'Ngoại tuyến';
            tabOffline.setAttribute('aria-pressed', String(scope === 'offline'));
            tabOffline.dataset.active = String(scope === 'offline');
        }
        if (tabAll) {
            tabAll.setAttribute('aria-pressed', String(scope === 'all'));
            tabAll.dataset.active = String(scope === 'all');
        }
        if (sortSelect) {
            sortSelect.hidden = scope === 'offline';
        }
        if (searchClear && searchInput) {
            searchClear.hidden = !searchInput.value.trim();
        }
        syncFilterUI();
    };

    const showEmpty = (
        title: string,
        message: string,
        action?: { label: string; run: () => void },
    ) => {
        if (grid) grid.replaceChildren();
        if (loadMoreBtn) loadMoreBtn.hidden = true;
        if (emptyTitle) emptyTitle.textContent = title;
        if (emptyMessage) emptyMessage.textContent = message;
        if (emptyAction) {
            if (action) {
                emptyAction.hidden = false;
                emptyAction.replaceChildren(
                    createElement(RefreshCw, { 'aria-hidden': 'true' }),
                    document.createTextNode(action.label),
                );
                emptyAction.onclick = action.run;
            } else {
                emptyAction.hidden = true;
                emptyAction.onclick = null;
            }
        }
        if (emptyState) emptyState.hidden = false;
    };

    const renderBooks = (books: PublicBookCard[], summaryText: string, hasMore: boolean) => {
        if (resultsSummary) {
            resultsSummary.textContent = summaryText;
            resultsSummary.hidden = !summaryText;
        }
        if (books.length === 0) {
            return;
        }
        if (emptyState) emptyState.hidden = true;
        const offlineSlugs = new Set(getOfflineBooks().map((item) => item.slug));
        if (grid) {
            grid.replaceChildren(
                ...books.map((book) =>
                    createDiscoverCard(book, offlineSlugs.has(book.slug), options.onOpenBook),
                ),
            );
        }
        if (loadMoreBtn) {
            loadMoreBtn.hidden = !hasMore;
            loadMoreBtn.disabled = false;
            loadMoreBtn.textContent = 'Xem thêm sách';
        }
    };

    const renderOfflineScope = () => {
        abortController?.abort();
        abortController = null;
        syncOnlineAndTabs();
        const term = queryText.trim().toLowerCase();
        const offline = getOfflineBooks().filter(
            (book) =>
                !term ||
                book.title.toLowerCase().includes(term) ||
                book.author.toLowerCase().includes(term) ||
                book.slug.toLowerCase().includes(term),
        );
        if (offline.length === 0) {
            if (resultsSummary) resultsSummary.hidden = true;
            showEmpty(
                term ? 'Không tìm thấy sách ngoại tuyến phù hợp' : 'Chưa có sách lưu ngoại tuyến',
                term
                    ? 'Hãy thử từ khóa khác hoặc quay lại danh sách Khám phá.'
                    : 'Mở một cuốn sách bất kỳ và chọn ⋯ → Lưu đọc ngoại tuyến để đọc ngay cả khi mất mạng.',
                {
                    label: term ? 'Xóa tìm kiếm' : 'Khám phá sách',
                    run: () => {
                        if (term && searchInput) {
                            searchInput.value = '';
                            queryText = '';
                            renderOfflineScope();
                        } else {
                            scope = 'all';
                            void fetchCatalog(1, false);
                        }
                    },
                },
            );
            return;
        }
        renderBooks(
            offline.map(shelfToCard),
            `${offline.length} cuốn sẵn sàng đọc ngoại tuyến`,
            false,
        );
    };

    const showSkeleton = () => {
        if (emptyState) emptyState.hidden = true;
        if (loadMoreBtn) loadMoreBtn.hidden = true;
        if (resultsSummary) {
            resultsSummary.textContent = 'Đang tải danh sách sách…';
            resultsSummary.hidden = false;
        }
        if (grid) {
            grid.replaceChildren(...Array.from({ length: 8 }, () => createSkeletonCard()));
        }
    };

    const fetchCatalog = async (page: number, append: boolean) => {
        abortController?.abort();
        const controller = new AbortController();
        abortController = controller;
        syncOnlineAndTabs();

        if (!append) {
            showSkeleton();
        } else if (loadMoreBtn) {
            loadMoreBtn.disabled = true;
            loadMoreBtn.textContent = 'Đang tải thêm…';
        }

        try {
            const response = await loadPublicBooks(
                {
                    q: queryText,
                    topic: selectedTopic || undefined,
                    language: selectedLanguage || undefined,
                    age: selectedAge,
                    sort,
                    page,
                    limit: 12,
                },
                controller.signal,
            );
            if (controller.signal.aborted) return;

            currentPage = response.meta.page;
            totalPages = Math.max(1, response.meta.totalPages);
            totalCount = response.meta.total;
            catalogBooks = append ? [...catalogBooks, ...response.data] : response.data;

            const hasActiveFilter = Boolean(queryText || activeFilterChips().length > 0);
            if (catalogBooks.length === 0) {
                if (resultsSummary) resultsSummary.hidden = true;
                showEmpty(
                    hasActiveFilter
                        ? 'Không tìm thấy cuốn sách phù hợp'
                        : 'Chưa có sách công khai nào',
                    hasActiveFilter
                        ? 'Thử thay đổi bộ lọc hoặc bấm Quét mã QR trên bìa sách để mở trực tiếp.'
                        : 'Bấm Quét mã QR trên bìa sách để bắt đầu đọc ngay.',
                    hasActiveFilter
                        ? {
                              label: 'Xóa bộ lọc',
                              run: () => {
                                  if (searchInput) searchInput.value = '';
                                  queryText = '';
                                  selectedTopic = '';
                                  selectedLanguage = '';
                                  selectedAge = undefined;
                                  void fetchCatalog(1, false);
                              },
                          }
                        : undefined,
                );
                return;
            }

            const summary = hasActiveFilter
                ? `${totalCount.toLocaleString('vi-VN')} kết quả`
                : `${totalCount.toLocaleString('vi-VN')} cuốn sách`;
            renderBooks(catalogBooks, summary, currentPage < totalPages);
        } catch {
            if (controller.signal.aborted) return;
            if (append && loadMoreBtn) {
                loadMoreBtn.disabled = false;
                loadMoreBtn.textContent = 'Thử tải thêm lại';
                return;
            }
            const offline = getOfflineBooks();
            if (offline.length > 0) {
                renderBooks(
                    offline.map(shelfToCard),
                    `Không kết nối được máy chủ · Đang hiển thị ${offline.length} cuốn đã lưu ngoại tuyến`,
                    false,
                );
                return;
            }
            if (resultsSummary) resultsSummary.hidden = true;
            showEmpty(
                navigator.onLine === false
                    ? 'Bạn đang ngoại tuyến'
                    : 'Chưa tải được danh sách sách',
                navigator.onLine === false
                    ? 'Kết nối mạng để khám phá sách mới, hoặc mở các sách đã lưu ngoại tuyến.'
                    : 'Không thể kết nối tới thư viện sách lúc này. Hãy thử tải lại hoặc quét mã QR trên sách.',
                {
                    label: 'Thử tải lại',
                    run: () => void fetchCatalog(1, false),
                },
            );
        }
    };

    const onOnlineChange = () => {
        if (!activeOnHome) return;
        syncOnlineAndTabs();
        if (navigator.onLine && scope === 'all' && catalogBooks.length === 0) {
            void fetchCatalog(1, false);
        }
    };

    window.addEventListener('online', onOnlineChange);
    window.addEventListener('offline', onOnlineChange);

    homeBrand?.addEventListener('click', () => {
        emptyEntry?.scrollTo({
            top: 0,
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
        if (scope !== 'all' || queryText || activeFilterChips().length > 0) {
            scope = 'all';
            queryText = '';
            selectedTopic = '';
            selectedLanguage = '';
            selectedAge = undefined;
            if (searchInput) searchInput.value = '';
            void fetchCatalog(1, false);
        }
    });

    filterBtn?.addEventListener('click', () => {
        if (!filterDialog) return;
        if (filterTopic) filterTopic.value = selectedTopic;
        if (filterLanguage) filterLanguage.value = selectedLanguage;
        if (filterAge) filterAge.value = selectedAge === undefined ? '' : String(selectedAge);
        if (!filterDialog.open) filterDialog.showModal();
    });

    filterReset?.addEventListener('click', () => {
        if (filterTopic) filterTopic.value = '';
        if (filterLanguage) filterLanguage.value = '';
        if (filterAge) filterAge.value = '';
    });

    filterForm?.addEventListener('submit', (event) => {
        event.preventDefault();
        selectedTopic = filterTopic?.value.trim() ?? '';
        selectedLanguage = filterLanguage?.value.trim() ?? '';
        const rawAge = filterAge?.value.trim() ?? '';
        if (rawAge === '') {
            selectedAge = undefined;
        } else {
            const parsedAge = Number.parseInt(rawAge, 10);
            selectedAge =
                Number.isInteger(parsedAge) && parsedAge >= 0 && parsedAge <= 150
                    ? parsedAge
                    : undefined;
        }
        filterDialog?.close();
        if (scope === 'all') void fetchCatalog(1, false);
    });

    scanQrBtn?.addEventListener('click', () => {
        options.onScanQr();
    });

    searchForm?.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!searchInput) return;
        if (debounceTimer) clearTimeout(debounceTimer);
        queryText = searchInput.value.trim();
        if (scope === 'offline') renderOfflineScope();
        else void fetchCatalog(1, false);
    });

    searchInput?.addEventListener('input', () => {
        syncOnlineAndTabs();
        const next = searchInput.value.trim();
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            queryText = next;
            if (scope === 'offline') renderOfflineScope();
            else void fetchCatalog(1, false);
        }, 260);
    });

    searchClear?.addEventListener('click', () => {
        if (!searchInput) return;
        searchInput.value = '';
        queryText = '';
        syncOnlineAndTabs();
        searchInput.focus();
        if (scope === 'offline') renderOfflineScope();
        else void fetchCatalog(1, false);
    });

    sortSelect?.addEventListener('change', () => {
        sort = sortSelect.value === 'popular' ? 'popular' : 'newest';
        if (scope === 'all') void fetchCatalog(1, false);
    });

    tabAll?.addEventListener('click', () => {
        if (scope === 'all') return;
        scope = 'all';
        void fetchCatalog(1, false);
    });

    tabOffline?.addEventListener('click', () => {
        if (scope === 'offline') return;
        scope = 'offline';
        renderOfflineScope();
    });

    loadMoreBtn?.addEventListener('click', () => {
        if (scope === 'all' && currentPage < totalPages) {
            void fetchCatalog(currentPage + 1, true);
        }
    });

    return {
        open() {
            activeOnHome = true;
            syncOnlineAndTabs();
            if (scope === 'offline') {
                renderOfflineScope();
            } else {
                void fetchCatalog(1, false);
            }
        },
        refresh() {
            if (!activeOnHome) return;
            syncOnlineAndTabs();
            if (scope === 'offline') {
                renderOfflineScope();
            } else if (catalogBooks.length > 0) {
                const hasActiveFilter = Boolean(queryText || activeFilterChips().length > 0);
                const summary = hasActiveFilter
                    ? `${totalCount.toLocaleString('vi-VN')} kết quả`
                    : `${totalCount.toLocaleString('vi-VN')} cuốn sách`;
                renderBooks(catalogBooks, summary, currentPage < totalPages);
            }
        },
        dispose() {
            activeOnHome = false;
            if (debounceTimer) clearTimeout(debounceTimer);
            abortController?.abort();
            abortController = null;
            window.removeEventListener('online', onOnlineChange);
            window.removeEventListener('offline', onOnlineChange);
        },
    };
}
