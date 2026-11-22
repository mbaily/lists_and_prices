/**
 * Share a width budget between errand texts, shortening only when they do not all fit.
 *
 * Water-filling: if the full texts fit within `budget`, they are returned unchanged.
 * Otherwise every text gets an equal cap, except that texts shorter than the cap keep
 * their full width and give their unused share to the rest. Texts over the cap are cut
 * at a word boundary (or mid-word when one word is too long) and end in an ellipsis.
 * The cap never drops below `minWidth`, so with many errands the result can exceed the
 * budget; the caller then scrolls.
 */
export const ELLIPSIS = '…';

export function shareCap(widths: readonly number[], budget: number): number {
    const sorted = [...widths].sort((a, b) => a - b);
    let remaining = budget;
    for (let index = 0; index < sorted.length; index++) {
        const share = remaining / (sorted.length - index);
        if (sorted[index] > share) return share;
        remaining -= sorted[index];
    }
    return Infinity;
}

export function truncateToWidth(text: string, cap: number, measure: (text: string) => number): string {
    if (measure(text) <= cap) return text;
    const fits = (prefix: string) => measure(prefix + ELLIPSIS) <= cap;
    const words = text.split(' ');
    // Longest whole-word prefix that fits, ignoring trailing punctuation and dashes.
    let low = 0, high = words.length - 1;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (fits(trimEnd(words.slice(0, mid).join(' ')))) low = mid; else high = mid - 1;
    }
    if (low > 0) return trimEnd(words.slice(0, low).join(' ')) + ELLIPSIS;
    // The first word alone is too wide: cut it by characters, keeping at least one.
    const chars = [...text];
    low = 1; high = chars.length - 1;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (fits(chars.slice(0, mid).join(''))) low = mid; else high = mid - 1;
    }
    return chars.slice(0, low).join('').trimEnd() + ELLIPSIS;
}

function trimEnd(text: string): string {
    return text.replace(/[\s,;:.\-–—(]+$/u, '');
}

export function fitErrandTexts(texts: readonly string[], budget: number, measure: (text: string) => number, minWidth = 0): string[] {
    const widths = texts.map(measure);
    const total = widths.reduce((sum, width) => sum + width, 0);
    if (total <= budget) return [...texts];
    let cap = Math.max(shareCap(widths, budget), minWidth);
    let fitted = texts.map(text => truncateToWidth(text, cap, measure));
    // Word-boundary cuts leave slack under the cap; raise the cap while it still fits.
    const step = Math.max(4, cap * .05);
    for (let tries = 0; tries < 40; tries++) {
        const next = texts.map(text => truncateToWidth(text, cap + step, measure));
        if (next.reduce((sum, text) => sum + measure(text), 0) > budget) break;
        cap += step;
        fitted = next;
    }
    return fitted;
}
