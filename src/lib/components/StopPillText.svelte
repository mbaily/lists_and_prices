<script lang="ts">
    import { onDestroy, tick } from 'svelte';
    import { fitErrandTexts } from '$lib/fitErrands';
    import { fitTwoLines } from '$lib/twoLineScroll';

    let { name, count, errands }: { name: string; count: number; errands: string[] } = $props();

    const countLabel = $derived(count ? `${count} errand${count === 1 ? '' : 's'}` : 'No errands');
    let shown = $state<string[]>([]);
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
        shown = errands;
        await tick();
        const text = box?.firstElementChild as HTMLElement | null;
        const errandElement = box?.querySelector('.stop-pill-errand');
        if (!box || !text || !errandElement || current !== run) { if (box) fitTwoLines(box); return; }
        text.style.width = '';
        const width = box.clientWidth;
        lastWidth = width;
        const lineHeight = parseFloat(getComputedStyle(text).lineHeight) || 20;
        const fitsTwoLines = () => text.offsetHeight <= lineHeight * 2 + 1;
        if (!fitsTwoLines()) {
            const measureErrand = measurer(errandElement);
            const dot = box.querySelector('.stop-pill-dot')?.getBoundingClientRect().width ?? 16;
            const fixed = measurer(box.querySelector('.stop-pill-name')!)(name) + dot
                + measurer(box.querySelector('.stop-pill-count')!)(String(count));
            const minWidth = parseFloat(getComputedStyle(errandElement).fontSize) * 4.5;
            for (let factor = .97; factor > .5; factor -= .05) {
                const budget = 2 * width * factor - fixed - errands.length * dot;
                shown = fitErrandTexts(errands, budget, measureErrand, minWidth);
                await tick();
                if (current !== run) return;
                if (fitsTwoLines()) break;
            }
        }
        // Anything still too long (many errands at the minimum size) scrolls sideways.
        fitTwoLines(box);
    }

    $effect(() => {
        void name; void count; void errands;
        fit();
    });

    $effect(() => {
        if (!box || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(() => { if (box && box.clientWidth !== lastWidth) fit(); });
        observer.observe(box);
        return () => observer.disconnect();
    });

    onDestroy(() => { run++; });
</script>

<span class="stop-pill-label" bind:this={box} title={`${name} · ${countLabel}${errands.map(errand => ` · ${errand}`).join('')}`}><span class="stop-pill-text"><span class="stop-pill-name">{name}</span><span class="stop-pill-dot" aria-hidden="true">•</span><small class="stop-pill-count" aria-label={countLabel}>{count}</small>{#each shown as errand}<span class="stop-pill-dot" aria-hidden="true">•</span><wbr><span class="stop-pill-errand">{errand}</span>{/each}</span></span>

<style>
    /* One text (name, count, errands) over at most two lines; long errands share the space evenly, and the rest scrolls sideways. */
    .stop-pill-label { flex: 1 1 0; min-width: 0; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
    .stop-pill-label::-webkit-scrollbar { display: none; }
    .stop-pill-text { display: block; line-height: 1.35; }
    .stop-pill-count { color: var(--text2); white-space: nowrap; }
    .stop-pill-errand { color: var(--text2); font-size: .85em; }
    /* Fixed rem sizes keep the gap either side of every dot the same. */
    .stop-pill-dot { padding: 0 .45rem; font-size: 1rem; color: var(--text); }
</style>
