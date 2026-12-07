/**
 * Tracks the visible viewport height for full-screen overlays (e.g. WikiModal,
 * WikiEditor) without pushing them down via `visualViewport.offsetTop`, which
 * can leave a black bar at the top on mobile Safari. Also resyncs WebKit's
 * visual viewport and fixed-layer touch hit-testing after keyboard open/close.
 */
export function computeOverlayHeight(
	win: { innerHeight: number },
	vv: { height: number; scale?: number } | null | undefined
): string {
	if (vv && (vv.scale ?? 1) <= 1.01 && vv.height > 0) {
		return `${Math.round(vv.height)}px`;
	}
	return win.innerHeight > 0 ? `${Math.round(win.innerHeight)}px` : '100%';
}

export function resetViewportScroll(anchorEl?: HTMLElement | null) {
	if (typeof window === 'undefined') return;
	const vv = window.visualViewport;
	if (vv && (vv.scale ?? 1) > 1.01) return;
	const drifted =
		window.scrollY !== 0 ||
		window.scrollX !== 0 ||
		(vv != null && (vv.offsetTop !== 0 || vv.offsetLeft !== 0));
	if (!drifted) return;

	if (document.documentElement) document.documentElement.scrollTop = 0;
	if (document.body) document.body.scrollTop = 0;
	window.scrollTo(0, 0);

	// On iOS Safari with `body { position: fixed }`, `window.scrollTo(0, 0)` can
	// be treated as a no-op when `window.scrollY` is already 0 even though
	// `visualViewport.offsetTop` is non-zero. Anchoring the top element pulls
	// WebKit's visual viewport back to y = 0.
	if (vv && vv.offsetTop !== 0 && anchorEl) {
		try {
			anchorEl.scrollIntoView({ block: 'start', behavior: 'instant' });
		} catch {
			anchorEl.scrollIntoView(true);
		}
	}
}

export function watchVisualViewport(
	onHeight: (height: string) => void,
	getContainer?: () => HTMLElement | null
): () => void {
	if (typeof window === 'undefined') return () => {};
	let rafId = 0;
	let resyncRafId = 0;
	let lastHeight = 0;
	const timers = new Set<ReturnType<typeof setTimeout>>();

	const nudgeCompositor = () => {
		const el = getContainer?.();
		if (!el) return;
		el.style.transform = 'translate3d(0, 0, 0)';
		void el.offsetHeight;
		if (resyncRafId) cancelAnimationFrame(resyncRafId);
		resyncRafId = requestAnimationFrame(() => {
			resyncRafId = 0;
			el.style.transform = '';
		});
	};

	const update = (forceResync = false) => {
		const vv = window.visualViewport;
		const currentHeight = vv ? Math.round(vv.height) : Math.round(window.innerHeight);
		const heightJumped = lastHeight > 0 && Math.abs(currentHeight - lastHeight) > 40;
		lastHeight = currentHeight;

		onHeight(computeOverlayHeight(window, vv));
		const container = getContainer?.() ?? null;
		const hadDrift =
			window.scrollY !== 0 || (vv != null && vv.offsetTop !== 0 && (vv.scale ?? 1) <= 1.01);
		resetViewportScroll(container);

		if (forceResync || heightJumped || hadDrift) {
			nudgeCompositor();
		}
	};

	const scheduleUpdate = (forceResync = false) => {
		if (rafId) cancelAnimationFrame(rafId);
		rafId = requestAnimationFrame(() => {
			rafId = 0;
			update(forceResync);
		});
	};

	const onViewportEvent = () => {
		update(false);
		scheduleUpdate(false);
	};

	const onFocusOut = () => {
		// Defer until after any in-flight tap/click finishes, then resync once
		// iOS Safari completes the keyboard dismissal animation.
		scheduleUpdate(true);
		for (const delay of [120, 320]) {
			const id = setTimeout(() => {
				timers.delete(id);
				update(true);
			}, delay);
			timers.add(id);
		}
	};

	const vv = window.visualViewport;
	if (vv) {
		vv.addEventListener('resize', onViewportEvent);
		vv.addEventListener('scroll', onViewportEvent);
	}
	window.addEventListener('resize', onViewportEvent);
	window.addEventListener('focusout', onFocusOut);

	update(false);

	return () => {
		if (rafId) cancelAnimationFrame(rafId);
		if (resyncRafId) cancelAnimationFrame(resyncRafId);
		for (const id of timers) clearTimeout(id);
		timers.clear();
		if (vv) {
			vv.removeEventListener('resize', onViewportEvent);
			vv.removeEventListener('scroll', onViewportEvent);
		}
		window.removeEventListener('resize', onViewportEvent);
		window.removeEventListener('focusout', onFocusOut);
	};
}
