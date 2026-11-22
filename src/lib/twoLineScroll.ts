/**
 * Svelte action for a sideways-scrolling box whose first child holds wrapping text.
 * CSS cannot wrap text evenly over a fixed number of lines inside a scroll area wider
 * than the screen, so this measures the text on one line and sets the child's width to
 * about half of that: the text wraps into two even lines, and when that is wider than
 * the box, the whole two-line block scrolls sideways. Text that fits on one line, or
 * wraps into two lines within the box, is left at the box width.
 */
export function twoLineScroll(node: HTMLElement, _content?: unknown) {
    const fit = () => {
        const text = node.firstElementChild as HTMLElement | null;
        if (!text) return;
        text.style.width = '';
        const available = node.clientWidth;
        if (!available) return;
        text.style.width = 'max-content';
        const oneLine = text.offsetWidth;
        text.style.width = '';
        const lineHeight = parseFloat(getComputedStyle(text).lineHeight) || 20;
        if (oneLine <= available || text.offsetHeight <= lineHeight * 2 + 1) return;
        let width = Math.max(available, Math.ceil(oneLine / 2) + 8);
        text.style.width = `${width}px`;
        // Long words can leave a third line; widen a little until it fits in two.
        for (let step = 0; step < 40 && text.offsetHeight > lineHeight * 2 + 1; step++) {
            width += 12;
            text.style.width = `${width}px`;
        }
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => fit());
    observer?.observe(node);
    fit();
    return {
        update() { fit(); },
        destroy() { observer?.disconnect(); },
    };
}
