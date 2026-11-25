<script lang="ts">
    import { onDestroy, tick } from 'svelte';
    import { fitErrandTexts } from '$lib/fitErrands';
    import { fitTwoLines } from '$lib/twoLineScroll';
    import type { StopPillErrand } from '$lib/errandGroups';
    import type { Errand } from '$lib/nearbyErrands';

    let { name, count, errands, expanded = false, onOpenErrand }: {
        name: string;
        count: number;
        errands: readonly StopPillErrand[];
        expanded?: boolean;
        onOpenErrand?: (errand: Errand) => void;
    } = $props();

    const countLabel = $derived(count ? `${count} errand${count === 1 ? '' : 's'}` : 'No errands');
    let shown = $state<{ text: string; entry: StopPillErrand }[]>([]);
    let box: HTMLElement | undefined = $state();
    let lastWidth = 0;
    let run = 0;
    let canvas: CanvasRenderingContext2D | null = null;

    function fontOf(element: Element): string {
        const style = getComputedStyle(element);
        return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    }

    function measurer(element: Element): (text: string) => number {
        canvas ??= document.createElement('canvas').getContext('2d');
        const context = canvas;
        if (!context) return text => text.length * 8;
        const font = fontOf(element);
        return text => { context.font = font; return context.measureText(text).width; };
    }

    /**
     * Show full errand texts when the whole pill fits in two lines; otherwise share the
     * two lines evenly between the errands (see fitErrandTexts), then check the wrapped
     * result and tighten if it still spills onto a third line.
     */
    async function fit() {
        const current = ++run;
        if (expanded) {
            shown = errands.map(entry => ({
                text: entry.errand?.item?.name?.replace(/\s+/g, ' ').trim() || entry.name,
                entry
            }));
            await tick();
            const text = box?.firstElementChild as HTMLElement | null;
            if (!box || !text || current !== run) return;
            text.style.width = '';
            lastWidth = box.clientWidth;
            return;
        }
        const names = errands.map(entry => entry.name);
        shown = errands.map(entry => ({ text: entry.name, entry }));
        await tick();
        const text = box?.firstElementChild as HTMLElement | null;
        if (!box || !text || current !== run) return;
        text.style.width = '';
        lastWidth = box.clientWidth;
        const errandElement = box.querySelector('.stop-pill-errand');
        if (!errandElement) { fitTwoLines(box); return; }
        const width = box.clientWidth;
        const lineHeight = parseFloat(getComputedStyle(text).lineHeight) || 20;
        const fitsTwoLines = () => text.offsetHeight <= lineHeight * 2 + 1;
        if (!fitsTwoLines()) {
            const measureErrand = measurer(errandElement);
            const dot = box.querySelector('.stop-pill-dot')?.getBoundingClientRect().width ?? 16;
            const fixed = measurer(box.querySelector('.stop-pill-name')!)(name) + dot
                + measurer(box.querySelector('.stop-pill-count')!)(String(count));
            const minWidth = parseFloat(getComputedStyle(errandElement).fontSize) * 4.5;
            for (let factor = .97; factor > .5; factor -= .05) {
                const budget = 2 * width * factor - fixed - names.length * dot;
                const fitted = fitErrandTexts(names, budget, measureErrand, minWidth);
                shown = errands.map((entry, index) => ({ text: fitted[index] ?? entry.name, entry }));
                await tick();
                if (current !== run) return;
                if (fitsTwoLines()) break;
            }
        }
        // Anything still too long (many errands at the minimum size) scrolls sideways.
        fitTwoLines(box);
    }

    $effect(() => {
        void name; void count; void errands; void expanded;
        fit();
    });

    $effect(() => {
        if (!box || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => { if (!expanded && box && box.clientWidth !== lastWidth) fit(); });
        observer.observe(box);
        return () => observer.disconnect();
    });

    onDestroy(() => { run++; });
</script>

<span class="stop-pill-label" class:expanded bind:this={box} title={`${name} · ${countLabel}${errands.map(entry => ` · ${entry.name}`).join('')}`}><span class="stop-pill-text"><span class="stop-pill-name">{name}</span><span class="stop-pill-dot" aria-hidden="true">•</span><small class="stop-pill-count" aria-label={countLabel}>{count}</small>{#each shown as item}<span class="stop-pill-dot" aria-hidden="true">•</span><wbr>{#if onOpenErrand}<button type="button" class="stop-pill-errand stop-pill-errand-link" title={`${item.entry.errand.list.name}: ${item.entry.name}`} onclick={() => onOpenErrand(item.entry.errand)}>{item.text}</button>{:else}<span class="stop-pill-errand">{item.text}</span>{/if}{/each}</span></span>

<style>
    /* One text (name, count, errands) over at most two lines; long errands share the space evenly, and the rest scrolls sideways. */
    .stop-pill-label { flex: 1 1 0; min-width: 0; padding: .25rem 0; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
    .stop-pill-label.expanded { overflow: visible; padding: .45rem 0; }
    .stop-pill-label::-webkit-scrollbar { display: none; }
    .stop-pill-text { display: block; line-height: 1.35; }
    .stop-pill-label.expanded .stop-pill-text { overflow-wrap: anywhere; }
    .stop-pill-count { color: var(--text2); white-space: nowrap; }
    .stop-pill-errand { color: var(--text2); font-size: .85em; }
    .stop-pill-errand-link { display: inline; padding: 0; margin: 0; border: 0; background: transparent; font: inherit; font-size: .85em; line-height: inherit; color: var(--text2); text-decoration: none; text-align: left; cursor: pointer; }
    .stop-pill-errand-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; border-radius: 3px; }
    /* Fixed rem sizes keep the gap either side of every dot the same. */
    .stop-pill-dot { padding: 0 .45rem; font-size: 1rem; color: var(--text); }
</style>
