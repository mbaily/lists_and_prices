/**
 * Tracks the visible viewport height for full-screen overlays (e.g. WikiModal,
 * WikiEditor) without pushing them down via `visualViewport.offsetTop`, which
 * can leave a black bar at the top when mobile keyboards open/close or inputs
 * are auto-focused.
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

export function resetViewportScroll() {
	if (typeof window === 'undefined') return;
	const vv = window.visualViewport;
	if (vv && (vv.scale ?? 1) > 1.01) return;
	if (window.scrollY !== 0 || window.scrollX !== 0 || (vv && (vv.offsetTop !== 0 || vv.offsetLeft !== 0))) {
		window.scrollTo(0, 0);
	}
}

export function watchVisualViewport(onHeight: (height: string) => void): () => void {
	if (typeof window === 'undefined') return () => {};
	let rafId = 0;
	const timers = new Set<ReturnType<typeof setTimeout>>();

	const update = () => {
		onHeight(computeOverlayHeight(window, window.visualViewport));
		resetViewportScroll();
	};

	const scheduleUpdate = () => {
		update();
		if (rafId) cancelAnimationFrame(rafId);
		rafId = requestAnimationFrame(() => {
			rafId = 0;
			update();
		});
	};

	const onFocusOut = () => {
		scheduleUpdate();
		for (const delay of [150, 350]) {
			const id = setTimeout(() => {
				timers.delete(id);
				update();
			}, delay);
			timers.add(id);
		}
	};

	const vv = window.visualViewport;
	if (vv) {
		vv.addEventListener('resize', scheduleUpdate);
		vv.addEventListener('scroll', scheduleUpdate);
	}
	window.addEventListener('resize', scheduleUpdate);
	window.addEventListener('focusout', onFocusOut);

	update();

	return () => {
		if (rafId) cancelAnimationFrame(rafId);
		for (const id of timers) clearTimeout(id);
		timers.clear();
		if (vv) {
			vv.removeEventListener('resize', scheduleUpdate);
			vv.removeEventListener('scroll', scheduleUpdate);
		}
		window.removeEventListener('resize', scheduleUpdate);
		window.removeEventListener('focusout', onFocusOut);
	};
}
