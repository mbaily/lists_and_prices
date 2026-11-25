<script lang="ts">
    import { onMount } from 'svelte';
    import { normalizePlaceName } from '$lib/dayStops';

    let { tag, history, suggestions = [], disabled = false, placeholder = '', autoFocus = false, onChoose, onForget, onCancel }: {
        tag: string;
        placeholder?: string;
        history: readonly string[];
        suggestions?: readonly string[];
        disabled?: boolean;
        autoFocus?: boolean;
        onChoose: (place: string) => void;
        onForget: (place: string) => void;
        onCancel?: () => void;
    } = $props();
    const uid = $props.id();
    let inputEl = $state<HTMLInputElement>();
    let value = $state('');
    let open = $state(false);
    let activeIndex = $state(-1);
    const query = $derived(value.replace(/\s+/g, ' ').trim().toLowerCase());
    const options = $derived.by(() => {
        const seen = new Set<string>();
        const list: { name: string; forgettable: boolean }[] = [];
        for (const place of history) {
            const norm = normalizePlaceName(place);
            if (!norm || seen.has(norm)) continue;
            seen.add(norm);
            list.push({ name: place, forgettable: true });
        }
        for (const place of suggestions) {
            const norm = normalizePlaceName(place);
            if (!norm || seen.has(norm)) continue;
            seen.add(norm);
            list.push({ name: place, forgettable: false });
        }
        return list;
    });
    const matches = $derived(options.filter(option => option.name.toLowerCase().includes(query) || normalizePlaceName(option.name).includes(normalizePlaceName(query))));
    const expanded = $derived(open && matches.length > 0);

    onMount(() => {
        if (autoFocus && !disabled) inputEl?.focus();
    });

    function choose(place: string) {
        const name = place.replace(/\s+/g, ' ').trim();
        if (!name || disabled) return;
        onChoose(name);
        value = '';
        open = false;
        activeIndex = -1;
    }
    function handleKey(event: KeyboardEvent) {
        if (event.key === 'Escape') {
            if (expanded) { open = false; activeIndex = -1; }
            else { open = false; activeIndex = -1; onCancel?.(); }
            return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            open = true;
            if (!matches.length) return;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            activeIndex = activeIndex < 0 ? (step > 0 ? 0 : matches.length - 1) : (activeIndex + step + matches.length) % matches.length;
        } else if (event.key === 'Enter') {
            event.preventDefault();
            choose(expanded && activeIndex >= 0 ? matches[activeIndex].name : value);
        }
    }
</script>

<div class="place-picker">
    <div class="input-row">
        <input bind:this={inputEl} id={uid} role="combobox" aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${uid}-results`}
            aria-label={`Where will you do this #${tag} errand?`}
            aria-activedescendant={expanded && activeIndex >= 0 ? `${uid}-option-${activeIndex}` : undefined}
            bind:value placeholder={placeholder || (tag === 'bank' ? 'Which bank or ATM?' : 'Where will you do this?')} autocomplete="off" {disabled}
            onfocus={() => open = true} onblur={() => { open = false; activeIndex = -1; }}
            oninput={() => { open = true; activeIndex = -1; }} onkeydown={handleKey} />
        <button type="button" class="set" disabled={disabled || !query} onclick={() => choose(value)}>Set</button>
    </div>
    <div id={`${uid}-results`} role="listbox" aria-label={`Suggested places for #${tag}`} hidden={!expanded}>
        {#each matches as option, index (option.name)}
            <div class="option-row">
                <button id={`${uid}-option-${index}`} type="button" role="option" tabindex="-1" class="option"
                    aria-selected={index === activeIndex} class:active={index === activeIndex}
                    onmousedown={event => event.preventDefault()} onclick={() => choose(option.name)}>{option.name}</button>
                {#if option.forgettable}
                    <button type="button" class="forget" tabindex="-1" aria-label={`Forget ${option.name} for #${tag}`} title="Remove from previous places"
                        {disabled} onmousedown={event => event.preventDefault()} onclick={() => onForget(option.name)}>×</button>
                {/if}
            </div>
        {/each}
    </div>
</div>

<style>
    .place-picker { margin: .3rem 0 .6rem; }
    input, button { font: inherit; color: var(--text); background: var(--bg2); border: 1px solid var(--border); border-radius: 6px; padding: .65rem; min-height: 44px; }
    button { cursor: pointer; } button:disabled { opacity: .5; cursor: default; }
    .input-row { display: flex; gap: .5rem; }
    input { flex: 1; min-width: 0; box-sizing: border-box; }
    .set { flex-shrink: 0; min-width: 56px; }
    [role='listbox'] { margin-top: .3rem; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; max-height: 240px; overflow-y: auto; }
    .option-row { display: flex; }
    .option-row + .option-row { border-top: 1px solid var(--border); }
    .option { flex: 1; min-width: 0; text-align: left; border: 0; border-radius: 0; overflow-wrap: anywhere; }
    .option.active, .option:hover { background: var(--accent); color: #fff; }
    .forget { flex-shrink: 0; width: 44px; border: 0; border-radius: 0; font-size: 1.2rem; color: var(--text2); }
</style>
