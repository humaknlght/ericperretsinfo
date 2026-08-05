// --- Type Definitions for Browser/External APIs ---

// Extend the global Window interface to let TypeScript know about Google Analytics functions.
// `declare global` is required because this file is an ES module — a bare
// `interface Window` would be module-local rather than augmenting the global.
declare global {
    interface Window {
        dataLayer: any[];
        gtag: (...args: any[]) => void;
        perret?: { audit(): string };
    }
}

interface Book {
    title: string;
    author: string;
    narrator: string;
    duration: string;
    rating: number;
    purchaseDate: string;
    coverUrl: string;
    audibleUrl?: string;
}

// --- Global State Variables ---

let originalSlides: number;
let currentIndex: number = 1; // Start at index 1 to show the first original image (index 0 is the leading buffer slide)
let backgroundInterval: ReturnType<typeof setInterval> | undefined;
let animateCarousel: () => void;
let updateSlideFilters: (index: number) => void;
let applySlideFiltersAfterMove: (index: number, animated: boolean) => void;

// Shared mutable state passed by reference to lazy view modules
// (art.ts / tea.ts). Each module reads/sets `originalMainHTML` so the
// homepage HTML can be restored when the user navigates back.
const viewState: { originalMainHTML: string | null } = { originalMainHTML: null };

// Cached after first fetch so re-renders after art→home restore are instant.
let cachedBooks: Book[] | null = null;


// --- Lazy CSS Loader ---

// Tracks which on-demand stylesheets have been injected so we don't
// duplicate <link> tags on repeated navigations.
const loadedCss = new Set<string>();

function ensureCss(href: string): Promise<void> {
    if (loadedCss.has(href)) return Promise.resolve();
    loadedCss.add(href);
    return new Promise((resolve, reject) => {
        const l = document.createElement('link');
        l.rel = 'stylesheet';
        l.href = href;
        l.onload = () => resolve();
        l.onerror = (err) => {
            loadedCss.delete(href);
            reject(err);
        };
        document.head.appendChild(l);
    });
}

// --- Lazy View Loaders ---

async function loadArtView(): Promise<void> {
    const [, mod] = await Promise.all([
        ensureCss('art/art.css'),
        import('./art/art.js'),
    ]);
    await mod.getAndLoadArt(viewState);
    syncViewTitle('✏️ ');
}

async function loadTeaView(): Promise<void> {
    const [, mod] = await Promise.all([
        ensureCss('tea/tea.css'),
        import('./tea/tea.js'),
    ]);
    await mod.getAndLoadTea(viewState);
    syncViewTitle('🍵 ');
}

// --- Utility Functions ---

/**
 * Sets the background image for the document.
 * @param {number} index The index of the background image.
 * @param {HTMLElement} carouselContainer The container element for the carousel.
 * @param {boolean} enableTransition Whether to animate the slide (true) or jump instantly (false).
 */
function setBackgroundImg(index: number, carouselContainer: Readonly<HTMLElement>, enableTransition: boolean = true): void {
    if (enableTransition) {
        // Keep every visible slide saturated while the track moves; otherwise
        // the incoming (not yet .active) slide reads as an instant desaturate
        // in the viewport center as soon as the transform starts.
        carouselContainer.classList.add('carousel-sliding');
    } else {
        carouselContainer.classList.remove('carousel-sliding');
    }
    carouselContainer.dataset.carouselIndex = String(index);
    carouselContainer.classList.toggle('carousel-animated', enableTransition);
}

// --- Setup and Event Initialization ---

/**
 * Sets up the carousel animation and its event listeners.
 */
function setup(): void {
    const carouselContainer = document.querySelector<HTMLElement>(".carousel-container")!;
    const slides = document.querySelectorAll<HTMLElement>(".carousel-slide")!;
    const totalSlides = slides.length;
    originalSlides = totalSlides - 2;

    // Cache the video element and its slide index once so updateSlideFilters
    // never has to query the DOM on every transition.
    let videoEl: HTMLVideoElement | null = null;
    let videoSlideIndex = -1;
    slides.forEach((s, i) => {
        const v = s.querySelector<HTMLVideoElement>('video');
        if (v) {
            videoEl = v;
            videoSlideIndex = i;
        }
    });

    let activeSlideIndex = currentIndex;

    // One-time warm-up of the muted background video's decoder pipeline.
    // The video slide normally goes 14+ seconds before being reached the
    // first time; without this the very first transition onto it pays
    // the full cold-start cost (download last bytes, decode frame 0,
    // upload to GPU) on the animation hot path. Muted autoplay is
    // permitted without a user gesture, so play() should succeed; if it
    // doesn't, we silently fall back to the original lazy behavior.
    if (videoEl !== null) {
        const v: HTMLVideoElement = videoEl;
        v.play()
            .then(() => v.pause())
            .catch(() => {});
    }

    /**
     * Moves `.active` to the center slide (full saturation via CSS).
     * Only touches the outgoing and incoming slides — no inline styles.
     * @param {number} index The index of the slide that should be fully saturated.
     */
    updateSlideFilters = (index: number): void => {
        if (index !== activeSlideIndex) {
            slides[activeSlideIndex]?.classList.remove('active');
            slides[index].classList.add('active');
            activeSlideIndex = index;
        }
        if (videoEl !== null) {
            if (index === videoSlideIndex) {
                videoEl.play().catch(() => {});
            } else {
                videoEl.pause();
            }
        }
    };

    applySlideFiltersAfterMove = (index: number, animated: boolean): void => {
        if (!animated) {
            updateSlideFilters(index);
        }
    };

    animateCarousel = () => {
        currentIndex++;
        setBackgroundImg(currentIndex, carouselContainer);
        applySlideFiltersAfterMove(currentIndex, true);
    };

    carouselContainer.addEventListener('transitionend', (e: TransitionEvent) => {
        if (e.propertyName !== 'transform' || e.target !== carouselContainer) {
            return;
        }

        carouselContainer.classList.remove('carousel-sliding');

        // If we've reached the duplicated last slide, instantly reset to the first original slide
        if (currentIndex >= originalSlides + 1) {
            currentIndex = 1;
            setBackgroundImg(currentIndex, carouselContainer, false);
            updateSlideFilters(currentIndex);
            return;
        }

        updateSlideFilters(currentIndex);
    });

    // Recalculate carousel position on window resize to maintain correct alignment
    let resizeTimeout: ReturnType<typeof setTimeout> | undefined;
    window.addEventListener('resize', () => {
        if (resizeTimeout) {
            clearTimeout(resizeTimeout);
        }
        resizeTimeout = setTimeout(() => {
            setBackgroundImg(currentIndex, carouselContainer, false);
        }, 150);
    });

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!mediaQuery.matches) {
        carouselContainer.addEventListener("animationend", (e: AnimationEvent) => {
            if (e.animationName === "carousel-container-enter" && e.target === carouselContainer) {
                carouselContainer.classList.remove("is-entering");
                backgroundInterval = setInterval(animateCarousel, 7000);
            }
        }, { once: true });
        scheduleEntranceAfterIdle();
        const onVisibilityChanged = () => {
            if (document.hidden) {
                clearInterval(backgroundInterval);
            } else if (backgroundInterval !== undefined) {
                backgroundInterval = setInterval(animateCarousel, 7000);
            }
        };
        document.addEventListener("visibilitychange", onVisibilityChanged, false);
    }
}

/**
 * Keeps the canonical link in sync with the current URL so search engines
 * index the correct URL for each view (?art, ?photos, or the base page).
 */
function syncCanonical(): void {
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical) {
        canonical.href = window.location.origin + window.location.pathname + window.location.search;
    }
}

function syncViewTitle(prefix = ''): void {
    document.title = prefix + document.title.replace(/^(✏️ |🍵 )/, '');
}

/**
 * Restores the homepage content, undoing an art/tea load.
 * Also re-renders the book grid so its event listeners (stripped by the
 * innerHTML assignment) are re-attached with fresh references.
 */
function restoreHome(): void {
    if (viewState.originalMainHTML === null) return;
    syncViewTitle();
    const content = document.querySelector<HTMLElement>(".content")!;
    const mainContent = content.querySelector<HTMLElement>("main")!;
    content.classList.remove("art");
    content.classList.remove("tea");
    mainContent.innerHTML = viewState.originalMainHTML;
    viewState.originalMainHTML = null;
    syncCanonical();
    if (cachedBooks) {
        const grid = mainContent.querySelector<HTMLElement>('.bookGrid');
        if (grid) renderBooks(cachedBooks, grid);
    }
}


/**
 * Escapes a string for safe insertion into HTML attribute values and text nodes.
 */
function escHtml(str: string): string {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Returns up to two initials from a book title, used as placeholder art.
 */
function bookInitials(title: string): string {
    return title.split(/\s+/).slice(0, 2).map(w => w[0] ?? '').join('').toUpperCase();
}

/** Defer work until CSS entrance animations finish (last: .content @ 2.8s + 0.5s). */
function afterEntranceAnimations(fn: () => void): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        fn();
        return;
    }
    const { classList } = document.body;
    if (classList.contains('hide') || classList.contains('show')) {
        fn();
        return;
    }
    const content = document.querySelector<HTMLElement>('.content');
    if (!content || getComputedStyle(content).animationName === 'none') {
        fn();
        return;
    }
    let called = false;
    const run = () => {
        if (called) return;
        called = true;
        fn();
    };
    const arm = () => {
        content.addEventListener('animationend', run, { once: true });
        setTimeout(run, 3400);
    };
    if (classList.contains('entrance-started')) {
        arm();
    } else {
        const observer = new MutationObserver(() => {
            if (document.body.classList.contains('entrance-started')) {
                observer.disconnect();
                arm();
            }
        });
        observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
}

/** Start homepage entrance animations after network and CPU are idle. */
function scheduleEntranceAfterIdle(): void {
    const { classList } = document.body;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
    }
    if (classList.contains('hide') || classList.contains('show') || classList.contains('entrance-started')) {
        return;
    }

    const startEntrance = () => {
        const bodyClassList = document.body.classList;
        if (bodyClassList.contains('hide') || bodyClassList.contains('show') || bodyClassList.contains('entrance-started')) {
            return;
        }
        bodyClassList.add('entrance-started');
    };

    const whenIdle = () => {
        if ('requestIdleCallback' in window) {
            requestIdleCallback(startEntrance, { timeout: 3000 });
        } else {
            setTimeout(startEntrance, 0);
        }
    };

    const whenNetworkIdle = () => {
        const fontsReady = document.fonts?.ready ?? Promise.resolve();
        fontsReady.then(whenIdle).catch(whenIdle);
    };

    if (document.readyState === 'complete') {
        whenNetworkIdle();
    } else {
        window.addEventListener('load', whenNetworkIdle, { once: true });
    }
}

const BOOKS_BATCH_SIZE = 10;
let renderBooksGeneration = 0;

function scheduleRenderWork(fn: () => void): void {
    if ('requestIdleCallback' in window) {
        requestIdleCallback(fn, { timeout: 50 });
    } else {
        setTimeout(fn, 0);
    }
}

/** Column count for the book grid (card min-width 140px + gap 0.75rem ≈ 12px). */
function bookGridColumnCount(grid: HTMLElement): number {
    const cardMinWidth = 140 + 12;
    return Math.max(1, Math.floor((grid.offsetWidth + 12) / cardMinWidth));
}

/** HTML for a single book card. Pass revealIndex to stagger entrance on expand. */
function bookCardHtml(book: Book, revealIndex?: number): string {
    const stars = book.rating > 0
        ? `<span class="bookCard-rating" aria-label="${book.rating} out of 5 stars">${'★'.repeat(book.rating)}${'☆'.repeat(5 - book.rating)}</span>`
        : '';
    const cover = book.coverUrl
        ? `<img src="${escHtml(book.coverUrl)}" alt="Cover of ${escHtml(book.title)}" width="140" height="140" loading="lazy" crossorigin="anonymous" />`
        : `<div class="bookCard-placeholder" aria-hidden="true">${escHtml(bookInitials(book.title))}</div>`;
    const durationHtml = book.duration
        ? `<p class="bookCard-duration">${escHtml(book.duration)}</p>`
        : '';
    const cardInner = `${cover}
                <div class="bookCard-info">
                    <p class="bookCard-title">${escHtml(book.title)}</p>
                    <p class="bookCard-author">${escHtml(book.author)}</p>
                    ${stars}
                    ${durationHtml}
                </div>`;
    const revealClass = revealIndex !== undefined ? ' bookCard--reveal' : '';
    const revealAttr = revealIndex !== undefined ? ` data-book-index="${revealIndex}"` : '';
    return book.audibleUrl
        ? `<a class="bookCard${revealClass}" role="listitem"${revealAttr} href="${escHtml(book.audibleUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${escHtml(book.title)} on Audible">${cardInner}</a>`
        : `<article class="bookCard${revealClass}" role="listitem"${revealAttr}>${cardInner}</article>`;
}

/** Appends books beyond the first visible row in idle-time batches. */
function appendRemainingBooks(
    books: Book[],
    cols: number,
    grid: HTMLElement,
    gen: number,
): void {
    let index = cols;

    const appendBatch = () => {
        if (gen !== renderBooksGeneration) return;

        const end = Math.min(index + BOOKS_BATCH_SIZE, books.length);
        grid.insertAdjacentHTML(
            'beforeend',
            books.slice(index, end).map((book, i) => bookCardHtml(book, index - cols + i)).join(''),
        );
        index = end;

        if (index < books.length) {
            scheduleRenderWork(appendBatch);
        }
    };

    scheduleRenderWork(appendBatch);
}

/** Removes cards beyond the first visible row when collapsing. */
function collapseBookGrid(grid: HTMLElement, cols: number): void {
    const cards = grid.querySelectorAll('.bookCard');
    for (let i = cols; i < cards.length; i++) {
        cards[i].remove();
    }
}

/** Wires up the "Show all" button after the initial visible row is rendered. */
function finishBookGrid(books: Book[], grid: HTMLElement, cols: number): void {
    grid.setAttribute('aria-busy', 'false');

    if (books.length <= cols) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bookShowMore';
    btn.textContent = `Show all ${books.length} books`;
    const gen = renderBooksGeneration;

    btn.addEventListener('click', () => {
        const expanded = grid.classList.toggle('bookGrid--expanded');
        if (expanded) {
            btn.textContent = 'Show fewer books';
            appendRemainingBooks(books, cols, grid, gen);
        } else {
            btn.textContent = `Show all ${books.length} books`;
            collapseBookGrid(grid, cols);
            document.getElementById('books')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    });

    grid.insertAdjacentElement('afterend', btn);
}

/**
 * Renders book cards into the .bookGrid element in batches so the main thread
 * can paint between chunks. Calling again (e.g. after art→home restore) is safe:
 * it cancels any in-flight render and removes stale show-more buttons.
 */
function renderBooks(books: Book[], grid: HTMLElement): void {
    if (!books.length) return;

    const gen = ++renderBooksGeneration;

    document.querySelector('.bookShowMore')?.remove();
    grid.classList.remove('bookGrid--expanded');
    grid.setAttribute('aria-busy', 'true');
    grid.innerHTML = '';

    const cols = bookGridColumnCount(grid);
    const initialCount = Math.min(books.length, cols);
    let index = 0;

    const appendBatch = () => {
        if (gen !== renderBooksGeneration) return;

        const end = Math.min(index + BOOKS_BATCH_SIZE, initialCount);
        grid.insertAdjacentHTML('beforeend', books.slice(index, end).map(bookCardHtml).join(''));
        index = end;

        if (index < initialCount) {
            scheduleRenderWork(appendBatch);
        } else {
            finishBookGrid(books, grid, cols);
        }
    };

    scheduleRenderWork(appendBatch);
}

/**
 * Fetches books/library.json (once) then renders the book grid.
 * Subsequent calls reuse the cached data — safe to call after restoreHome().
 */
async function fetchBooks(): Promise<void> {
    try {
        if (!cachedBooks) {
            const response = await fetch('books/library.json');
            if (!response.ok) return;
            cachedBooks = await response.json() as Book[];
        }
        const grid = document.querySelector<HTMLElement>('.bookGrid');
        if (!grid) return;
        afterEntranceAnimations(() => renderBooks(cachedBooks!, grid));
    } catch {
        // Silently fail — the section simply stays empty
    }
}

// --- Document Ready / Main Execution ---

/**
 * Main function to run when the DOM is ready.
 */
/** Wire up the hero scroll-down hint (fade out after scroll, smooth scroll on click). */
function syncScrollHint(): void {
    document.body.classList.toggle('scrolled-past-hero', window.scrollY > window.innerHeight * 0.15);
}

function scrollPageToTop(behavior: ScrollBehavior): Promise<void> {
    if (window.scrollY === 0) {
        syncScrollHint();
        return Promise.resolve();
    }
    if (behavior === 'instant') {
        document.documentElement.scrollTop = document.body.scrollTop = 0;
        syncScrollHint();
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        let done = false;
        const finish = () => {
            if (done) {
                return;
            }
            done = true;
            window.removeEventListener('scroll', onScroll);
            document.documentElement.scrollTop = document.body.scrollTop = 0;
            syncScrollHint();
            resolve();
        };
        const onScroll = () => {
            if (window.scrollY <= 1) {
                finish();
            }
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setTimeout(finish, 800);
    });
}

function setupScrollHint(): void {
    const hint = document.querySelector<HTMLButtonElement>('.scroll-hint');
    const target = document.querySelector<HTMLElement>('.content');
    if (!hint || !target) {
        return;
    }

    hint.addEventListener('click', () => {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    window.addEventListener('scroll', syncScrollHint, { passive: true });
    syncScrollHint();
}

/**
 * Orbits the hero name on a virtual sphere, tracking the mouse (desktop)
 * or phone tilt (mobile). Transform is:
 *   translateZ(-R) → rotateY/rotateX → translateZ(R)
 * so the text rides the sphere surface and faces outward.
 */
function setupTitleGravity(): void {
    const text = document.querySelector<HTMLElement>('.title-text');
    const header = document.querySelector<HTMLElement>('header');
    if (!text || !header) {
        return;
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reducedMotion.matches) {
        return;
    }

    const finePointer = window.matchMedia('(pointer: fine)');
    /** Sphere radius in px — tighter = more obvious curvature. */
    const SPHERE_RADIUS = 420;
    /** Max angular travel from the front pole (radians). */
    const MAX_ANGLE = Math.PI / 6.4;
    const STIFFNESS = 0.16;
    const DAMPING = 0.74;
    /** Degrees of phone tilt that map to full MAX_ANGLE. */
    const TILT_FULL_DEG = 26;

    const clamp = (value: number, min: number, max: number) =>
        Math.min(max, Math.max(min, value));

    /**
     * Maps a unit-ish direction (nx, ny in roughly [-1, 1]) onto sphere angles.
     * Caps the combined angular distance so corners don't overshoot MAX_ANGLE.
     */
    const anglesFromPull = (nx: number, ny: number) => {
        const yaw = nx * MAX_ANGLE;
        // Negate so downward input (positive CSS Y) pitches the sphere the same way.
        const pitch = -ny * MAX_ANGLE;
        const mag = Math.hypot(yaw, pitch);
        if (mag <= MAX_ANGLE || mag < 1e-6) {
            return { yaw, pitch };
        }
        const scale = MAX_ANGLE / mag;
        return { yaw: yaw * scale, pitch: pitch * scale };
    };

    // Viewport center until the first real pointermove (0,0 is top-left and
    // wrongly pulls the title on the initial scroll before any mouse sample).
    let mouseX = window.innerWidth / 2;
    let mouseY = window.innerHeight / 2;
    let hasPointerSample = false;
    let mouseInRange = false;
    let tiltYaw = 0;
    let tiltPitch = 0;
    let tiltActive = false;
    let headerVisible = false;
    /** Title rest center in page coordinates (scroll-stable). */
    let restPageX = 0;
    let restPageY = 0;
    let yaw = 0;
    let pitch = 0;
    let velYaw = 0;
    let velPitch = 0;
    let rafId = 0;
    let active = false;
    let orientationListening = false;
    let baseBeta: number | null = null;
    let baseGamma: number | null = null;

    const inputActive = () => mouseInRange || tiltActive;

    const stop = () => {
        if (!rafId) {
            return;
        }
        cancelAnimationFrame(rafId);
        rafId = 0;
        active = false;
    };

    const resetTransform = () => {
        yaw = pitch = velYaw = velPitch = 0;
        text.style.transform = '';
    };

    /** Rest center without the live 3D transform, stored in page coords. */
    const updateRestCenter = () => {
        const prev = text.style.transform;
        text.style.transform = '';
        const rect = text.getBoundingClientRect();
        restPageX = rect.left + window.scrollX + rect.width / 2;
        restPageY = rect.top + window.scrollY + rect.height / 2;
        text.style.transform = prev;
    };

    const applyTransform = () => {
        if (Math.abs(yaw) < 1e-4 && Math.abs(pitch) < 1e-4) {
            text.style.transform = '';
            return;
        }
        const yDeg = (yaw * 180 / Math.PI).toFixed(3);
        const pDeg = (pitch * 180 / Math.PI).toFixed(3);
        // Orbit on the sphere: move to center, rotate, push back out to the surface.
        text.style.transform =
            `translate3d(0, 0, ${-SPHERE_RADIUS}px) ` +
            `rotateY(${yDeg}deg) rotateX(${pDeg}deg) ` +
            `translate3d(0, 0, ${SPHERE_RADIUS}px)`;
    };

    const tick = () => {
        let targetYaw = 0;
        let targetPitch = 0;
        const photoMode = document.body.classList.contains('hide');

        if (!photoMode && tiltActive) {
            targetYaw = tiltYaw;
            targetPitch = tiltPitch;
        } else if (!photoMode && mouseInRange) {
            const { width, height } = header.getBoundingClientRect();
            // Page → viewport each frame so scroll keeps mouse/title alignment.
            const restCX = restPageX - window.scrollX;
            const restCY = restPageY - window.scrollY;
            const nx = clamp((mouseX - restCX) / Math.max(width * 0.5, 1), -1, 1);
            const ny = clamp((mouseY - restCY) / Math.max(height * 0.5, 1), -1, 1);
            const angles = anglesFromPull(nx, ny);
            targetYaw = angles.yaw;
            targetPitch = angles.pitch;
        }

        const ay = (targetYaw - yaw) * STIFFNESS;
        const ap = (targetPitch - pitch) * STIFFNESS;
        velYaw = (velYaw + ay) * DAMPING;
        velPitch = (velPitch + ap) * DAMPING;
        yaw += velYaw;
        pitch += velPitch;

        applyTransform();

        const stillMoving =
            Math.abs(velYaw) > 0.0002 ||
            Math.abs(velPitch) > 0.0002 ||
            Math.abs(yaw) > 0.0005 ||
            Math.abs(pitch) > 0.0005 ||
            inputActive();

        if (stillMoving) {
            rafId = requestAnimationFrame(tick);
        } else {
            resetTransform();
            rafId = 0;
            active = false;
        }
    };

    const start = () => {
        if (active) {
            return;
        }
        active = true;
        rafId = requestAnimationFrame(tick);
    };

    const teardownMouse = () => {
        header.removeEventListener('pointermove', onPointerMove);
        header.removeEventListener('pointerleave', onPointerLeave);
        window.removeEventListener('resize', onResize);
        document.removeEventListener('scroll', onScroll, true);
    };

    const ensurePointerDefaults = () => {
        if (!hasPointerSample) {
            mouseX = window.innerWidth / 2;
            mouseY = window.innerHeight / 2;
        }
    };

    const syncMouseInRange = () => {
        ensurePointerDefaults();
        const rect = header.getBoundingClientRect();
        mouseInRange =
            mouseX >= rect.left &&
            mouseX <= rect.right &&
            mouseY >= rect.top &&
            mouseY <= rect.bottom;
    };

    const onResize = () => {
        ensurePointerDefaults();
        updateRestCenter();
        syncMouseInRange();
        if (mouseInRange || Math.abs(yaw) > 0.0005 || Math.abs(pitch) > 0.0005) {
            start();
        }
    };

    /** Scroll moves the title under a still cursor — no pointermove fires. */
    const onScroll = () => {
        if (!finePointer.matches) {
            return;
        }
        // Until the first real move, treat the pointer as viewport center
        // (not 0,0 top-left). Always re-sync on scroll so rotation updates.
        syncMouseInRange();
        if (mouseInRange || Math.abs(yaw) > 0.0005 || Math.abs(pitch) > 0.0005) {
            start();
        }
    };

    const onPointerMove = (event: PointerEvent) => {
        mouseX = event.clientX;
        mouseY = event.clientY;
        hasPointerSample = true;
        if (!mouseInRange) {
            updateRestCenter();
        }
        mouseInRange = true;
        start();
    };

    const onPointerLeave = () => {
        // Browsers often fire leave while scrolling even if the cursor still
        // sits over the header — trust geometry, not the event alone.
        syncMouseInRange();
        start();
    };

    const onDeviceOrientation = (event: DeviceOrientationEvent) => {
        if (event.beta == null || event.gamma == null) {
            return;
        }

        if (baseBeta === null || baseGamma === null) {
            baseBeta = event.beta;
            baseGamma = event.gamma;
        }

        const scale = 1 / TILT_FULL_DEG;
        const angles = anglesFromPull(
            clamp((event.gamma - baseGamma) * scale, -1, 1),
            clamp((event.beta - baseBeta) * scale, -1, 1),
        );
        tiltYaw = angles.yaw;
        tiltPitch = angles.pitch;
        tiltActive = headerVisible && !document.body.classList.contains('hide');

        if (tiltActive) {
            start();
        }
    };

    const detachOrientation = () => {
        if (!orientationListening) {
            return;
        }
        window.removeEventListener('deviceorientation', onDeviceOrientation);
        orientationListening = false;
        tiltActive = false;
        tiltYaw = tiltPitch = 0;
        baseBeta = baseGamma = null;
    };

    const attachOrientation = () => {
        if (orientationListening) {
            return;
        }
        window.addEventListener('deviceorientation', onDeviceOrientation);
        orientationListening = true;
    };

    type OrientationPermission = 'granted' | 'denied' | 'default';
    type DOEConstructor = {
        requestPermission?: () => Promise<OrientationPermission>;
    };

    const enableOrientation = async () => {
        const requestPermission = (DeviceOrientationEvent as unknown as DOEConstructor)
            .requestPermission;

        if (typeof requestPermission === 'function') {
            try {
                if (await requestPermission() !== 'granted') {
                    return;
                }
            } catch {
                return;
            }
        }

        attachOrientation();
    };

    const teardownTilt = () => {
        header.removeEventListener('pointerdown', onHeaderPermissionTap);
        observer.disconnect();
        detachOrientation();
    };

    const onHeaderPermissionTap = () => {
        void enableOrientation();
    };

    const observer = new IntersectionObserver(
        (entries) => {
            headerVisible = entries.some((entry) => entry.isIntersecting);
            if (!headerVisible) {
                tiltActive = false;
                tiltYaw = tiltPitch = 0;
                baseBeta = baseGamma = null;
                start();
            } else if (orientationListening) {
                tiltActive = !document.body.classList.contains('hide');
                start();
            }
        },
        { threshold: 0.2 },
    );

    if (finePointer.matches) {
        updateRestCenter();
        window.addEventListener('resize', onResize, { passive: true });
        // Scroll does not bubble; capture on document catches documentElement/body.
        document.addEventListener('scroll', onScroll, { passive: true, capture: true });
        header.addEventListener('pointermove', onPointerMove, { passive: true });
        header.addEventListener('pointerleave', onPointerLeave);
    } else {
        observer.observe(header);

        const needsPermission = typeof (DeviceOrientationEvent as unknown as DOEConstructor)
            .requestPermission === 'function';

        if (needsPermission) {
            // iOS: must request from a user gesture (header tap).
            header.addEventListener('pointerdown', onHeaderPermissionTap, { passive: true, once: true });
        } else {
            // Android / others: attach as soon as sensors are allowed by Permissions-Policy.
            void enableOrientation();
        }
    }

    reducedMotion.addEventListener('change', (event) => {
        if (!event.matches) {
            return;
        }
        stop();
        resetTransform();
        if (finePointer.matches) {
            teardownMouse();
        } else {
            teardownTilt();
        }
    });
}

function ready(): void {
    setup();
    setupScrollHint();
    setupTitleGravity();
    fetchBooks();

    const toggle = document.getElementById('dark-mode-toggle')! as HTMLInputElement;
    toggle.addEventListener('change', () => {
        document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!.content
            = toggle.checked ? 'dark' : 'light';
    });

    const navOpenerButton = document.querySelector<HTMLButtonElement>(".navOpener > button")!;
    navOpenerButton.addEventListener("click", (event) => {
        const button = event.currentTarget as HTMLButtonElement;
        button.classList.toggle("open");
        const isExpanded = button.getAttribute("aria-expanded") === "true";
        button.setAttribute("aria-expanded", isExpanded ? "false" : "true");
        document.querySelector(".navHolder")!.classList.toggle("open");
    });

    const meLink = document.querySelector<HTMLAnchorElement>("#me")!;
    meLink.addEventListener("click", (event) => {
        const link = event.currentTarget as HTMLAnchorElement;
        const div = document.createElement("div");
        div.className = "me";
        div.innerHTML = '<iframe width="200" height="200" title="YouTube Video" src="https://www.youtube-nocookie.com/embed/EErY75MXYXI?rel=0&amp;controls=0&amp;showinfo=0&amp;autoplay=1&amp;modestbranding=1" frameborder="0" allow="autoplay;encrypted-media"></iframe>';
        link.parentNode?.replaceChild(div, link);

        div.querySelector("iframe")?.focus();
    });

    document.querySelector<HTMLAnchorElement>("a.art")!.addEventListener("click", (event) => {
        event.preventDefault();
        if (window.location.pathname === "/art") {
            navOpenerButton.click();
            return;
        }
        history.pushState({ view: "art" }, "", "/art");
        syncCanonical();
        loadArtView();
        navOpenerButton.click();
    });

    document.querySelectorAll<HTMLAnchorElement>("a.tea").forEach((teaLink) => {
        teaLink.addEventListener("click", (event) => {
            event.preventDefault();
            if (window.location.pathname === "/tea") {
                navOpenerButton.click();
                return;
            }
            history.pushState({ view: "tea" }, "", "/tea");
            syncCanonical();
            loadTeaView();
            navOpenerButton.click();
        });
    });

    document.querySelector<HTMLAnchorElement>("a.books")!.addEventListener("click", (event) => {
        event.preventDefault();
        if (document.querySelector(".navHolder")!.classList.contains("open")) {
            navOpenerButton.click();
        }
        if (window.location.pathname === "/art" || window.location.pathname === "/tea") {
            history.pushState(null, "", "/");
            restoreHome();
            syncCanonical();
            document.getElementById('books')?.scrollIntoView({ behavior: 'smooth' });
        } else {
            if (cachedBooks) {
                const grid = document.querySelector<HTMLElement>('.bookGrid');
                if (grid) renderBooks(cachedBooks, grid);
            }
            document.getElementById('books')?.scrollIntoView({ behavior: 'smooth' });
        }
    });

    const PHOTO_CLASSES = [
        "photos-expanding", "photos-expanded", "photos-controls",
        "photos-closing", "photos-collapsing",
    ] as const;
    const PHOTOS_CHROME_MS = 1000;
    const PHOTOS_EXPAND_MS = 750;

    let photosWasPushed = false;
    let photoStageTimers: ReturnType<typeof setTimeout>[] = [];

    const carouselContainer = document.querySelector<HTMLElement>(".carousel-container")!;
    const photoLeft = document.querySelector<HTMLButtonElement>(".photoB>.l")!;
    const photoRight = document.querySelector<HTMLButtonElement>(".photoB>.r")!;

    const clearPhotoStages = (): void => {
        photoStageTimers.forEach(clearTimeout);
        photoStageTimers = [];
    };

    const schedulePhotoStage = (run: () => void, delayMs: number): void => {
        photoStageTimers.push(setTimeout(run, delayMs));
    };

    const photoMotionEnabled = (): boolean =>
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const isPhotoNavReady = (): boolean =>
        document.body.classList.contains("hide")
        && document.body.classList.contains("photos-expanded");

    const preparePhotoCarousel = (): void => {
        carouselContainer.classList.remove("carousel-animated", "carousel-sliding");
    };

    const syncPhotoNavButtons = (): void => {
        photoLeft.disabled = currentIndex === 1;
        photoRight.disabled = currentIndex === originalSlides;
    };

    const navigatePhoto = (delta: -1 | 1): void => {
        currentIndex += delta;
        setBackgroundImg(currentIndex, carouselContainer);
        // Photo slides are 100vw — deferring .active only delayed scale(1.1) until transitionend.
        applySlideFiltersAfterMove(currentIndex, false);
        syncPhotoNavButtons();
    };

    const enterPhotoMode = (instant = false, skipScroll = false): void => {
        clearPhotoStages();
        preparePhotoCarousel();
        if (backgroundInterval) {
            clearInterval(backgroundInterval);
        }
        if (document.querySelector(".navHolder")!.classList.contains("open")) {
            navOpenerButton.click();
        }
        if (!skipScroll) {
            document.body.scrollTop = document.documentElement.scrollTop = 0;
            syncScrollHint();
        }
        document.body.classList.remove("show", ...PHOTO_CLASSES);
        document.body.classList.add("hide");
        document.querySelectorAll<HTMLAnchorElement>("a").forEach(a => a.tabIndex = -1);
        document.querySelectorAll<HTMLButtonElement>("button").forEach(b => b.removeAttribute("tabIndex"));
        syncPhotoNavButtons();
        syncCanonical();

        if (instant || !photoMotionEnabled()) {
            document.body.classList.add("photos-expanded", "photos-controls");
            return;
        }

        schedulePhotoStage(() => document.body.classList.add("photos-expanding"), PHOTOS_CHROME_MS);
        schedulePhotoStage(() => {
            document.body.classList.remove("photos-expanding");
            document.body.classList.add("photos-expanded", "photos-controls");
        }, PHOTOS_CHROME_MS + PHOTOS_EXPAND_MS);
    };

    const finishClosePhotoMode = (): void => {
        backgroundInterval = setInterval(animateCarousel, 7000);
        document.body.classList.remove("hide", ...PHOTO_CLASSES);
        document.body.classList.add("show");
        syncScrollHint();
        document.querySelectorAll<HTMLAnchorElement>("a").forEach(a => a.removeAttribute("tabIndex"));
        document.querySelectorAll<HTMLButtonElement>(".photoB > button").forEach(b => b.tabIndex = -1);
        document.querySelector<HTMLElement>("a.photos")?.focus();
        syncCanonical();
    };

    const closePhotoMode = (): void => {
        clearPhotoStages();
        photosWasPushed = false;
        if (!document.body.classList.contains("hide")) {
            return;
        }

        preparePhotoCarousel();
        if (!photoMotionEnabled()) {
            finishClosePhotoMode();
            return;
        }

        let collapseDelay = 0;
        if (document.body.classList.contains("photos-controls")) {
            document.body.classList.add("photos-closing");
            document.body.classList.remove("photos-controls");
            collapseDelay = PHOTOS_EXPAND_MS;
        } else {
            document.body.classList.remove("photos-expanding");
            if (document.body.classList.contains("photos-expanded")) {
                document.body.classList.add("photos-closing");
                collapseDelay = PHOTOS_EXPAND_MS;
            }
        }

        if (document.body.classList.contains("photos-expanded")) {
            schedulePhotoStage(() => {
                void carouselContainer.offsetWidth;
                document.body.classList.add("photos-collapsing");
            }, collapseDelay);
            schedulePhotoStage(finishClosePhotoMode, collapseDelay + PHOTOS_EXPAND_MS);
        } else {
            schedulePhotoStage(finishClosePhotoMode, collapseDelay);
        }
    };

    // Closes photo mode: goes back in history if we pushed an entry,
    // otherwise replaces the URL and closes directly (handles direct-load case).
    const triggerClose = () => {
        if (photosWasPushed) {
            history.back(); // popstate fires → closePhotoMode()
        } else {
            history.replaceState(null, "", "/");
            closePhotoMode();
        }
    };

    window.addEventListener("popstate", (event) => {
        if (document.body.classList.contains("hide")) {
            closePhotoMode();
        }
        if (event.state?.view === "art") {
            syncCanonical();
            loadArtView();
        } else if (event.state?.view === "tea") {
            syncCanonical();
            loadTeaView();
        } else if (event.state?.view === "photos") {
            photosWasPushed = true;
            enterPhotoMode();
        } else {
            restoreHome();
        }
    });

    document.querySelector<HTMLAnchorElement>("a.photos")!.addEventListener("click", (event) => {
        event.preventDefault();
        photosWasPushed = true;
        history.pushState({ view: "photos" }, "", "/photos");
        const beginPhotoMode = (skipScroll = false) => enterPhotoMode(false, skipScroll);
        if (window.scrollY === 0) {
            beginPhotoMode();
            return;
        }
        if (document.querySelector(".navHolder")!.classList.contains("open")) {
            navOpenerButton.click();
        }
        const behavior = photoMotionEnabled() ? 'smooth' : 'instant';
        scrollPageToTop(behavior).then(() => beginPhotoMode(true));
    });

    const photoControls = document.querySelector(".photoB");
    if (photoControls) {
        photoControls.querySelector(".x")!.addEventListener("click", (event) => {
            event.preventDefault();
            triggerClose();
        });

        photoLeft.addEventListener("click", (event) => {
            event.preventDefault();
            navigatePhoto(-1);
        });

        photoRight.addEventListener("click", (event) => {
            event.preventDefault();
            navigatePhoto(1);
        });

        // --- Swipe Support for Mobile ---
        let touchStartX = 0;
        let touchEndX = 0;

        const handleGesture = () => {
            if (!isPhotoNavReady()) {
                return;
            }

            const swipeThreshold = 50;
            const diff = touchStartX - touchEndX;

            if (Math.abs(diff) > swipeThreshold) {
                if (diff > 0 && !photoRight.disabled) {
                    photoRight.click();
                } else if (diff < 0 && !photoLeft.disabled) {
                    photoLeft.click();
                }
            }
        };

        carouselContainer.addEventListener('touchstart', (e: TouchEvent) => {
            touchStartX = e.changedTouches[0].screenX;
        }, { passive: true });

        carouselContainer.addEventListener('touchend', (e: TouchEvent) => {
            touchEndX = e.changedTouches[0].screenX;
            handleGesture();
        }, { passive: true });
    }

    document.addEventListener("keydown", (event: KeyboardEvent) => {
        if (!document.body.classList.contains("hide")) {
            return;
        }
        if (event.key === "Escape") {
            triggerClose();
        } else if (!isPhotoNavReady()) {
            return;
        } else if (event.key === "ArrowLeft" && !photoLeft.disabled) {
            photoLeft.click();
        } else if (event.key === "ArrowRight" && !photoRight.disabled) {
            photoRight.click();
        }
    });

    if (window.location.pathname === "/art") {
        history.replaceState({ view: "art" }, "", "/art");
        syncCanonical();
        loadArtView();
    } else if (window.location.pathname === "/tea") {
        history.replaceState({ view: "tea" }, "", "/tea");
        syncCanonical();
        loadTeaView();
    } else if (window.location.pathname === "/photos") {
        history.replaceState({ view: "photos" }, "", "/photos");
        enterPhotoMode(true);
    }
}

// --- Initialization Logic ---

// Module scripts are deferred, so by the time this runs the DOM is parsed.
// Guard with readyState anyway to cover edge cases.
switch (document.readyState) {
    case "interactive":
    case "complete":
        ready();
        break;
    default:
        window.addEventListener("DOMContentLoaded", ready);
}

// --- Google Analytics ---

const GA_ID = 'G-SCCSHETMD9';

function initGoogleAnalytics(): void {
    window.dataLayer = window.dataLayer || [];
    function gtag(...args: any[]) { window.dataLayer.push(args); }
    window.gtag = gtag;
    gtag('js', new Date());
    gtag('config', GA_ID);

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(script);
}


afterEntranceAnimations(() => {
    initGoogleAnalytics();

    const badge = 'background:#222;color:#ebebeb;padding:2px 6px;border-radius:3px;font-weight:700';
    console.log('%cInspection noted.%c Hand-coded.', badge, 'color:inherit');
    console.log('%cperret.audit()%c for the unofficial report.', badge, 'color:inherit');
   
    let auditReportPrinted = false;
    window.perret = {
        audit(): string {
            if (auditReportPrinted) {
                return 'Audit already on file.';
            }
            auditReportPrinted = true;
            console.groupCollapsed('Lighthouse (unverified)');
            console.table({ Performance: 100, Accessibility: 100, 'Best Practices': 100, SEO: 100, Morale: 100, Sleep: '🤤' });
            console.log('Methodology: trust.');
            const achieve = 'background:#b8860b;color:#000;padding:3px 8px;font-weight:900;letter-spacing:.05em';
            console.log('%c NEW ACHIEVEMENT!', achieve);
            console.log('%c Console Goblin ', achieve);
            console.log('You opened DevTools without a quest marker. The System notes your curiosity.');
            console.log('Reward: Unofficial audit privileges. +0 XP. Morale already maxed.');
            console.groupEnd();
            return 'Report printed above.';
        },
    };
});

// Required to make this file a module so dynamic import() works against
// the other module chunks (art.js / tea.js).
export {};
