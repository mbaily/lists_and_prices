<script lang="ts">
    import { distanceKm, type Coordinates, type RetailLocation } from '$lib/retailLocations';
    import { normalizePlaceName, placeKey } from '$lib/dayStops';

    type Choice = { key: string; name: string; locationId?: string; detail: string };
    let { locations, origin, existingKeys, existingNames = new Set<string>(), disabled = false, onAdd }: {
        locations: readonly RetailLocation[];
        origin: Coordinates | null;
        existingKeys: ReadonlySet<string>;
        existingNames?: ReadonlySet<string>;
        disabled?: boolean;
        onAdd: (stop: { key: string; name: string; locationId?: string }) => void;
    } = $props();
    const uid = $props.id();
    let value = $state('');
    let open = $state(false);
    let activeIndex = $state(0);
    const typed = $derived(value.replace(/\s+/g, ' ').trim());
    const query = $derived(typed.toLowerCase());

    function label(km: number) { return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`; }
    const choices = $derived.by((): Choice[] => {
        if (!query) return [];
        const found = locations
            .filter(location => !existingKeys.has(location.id) && !existingNames.has(normalizePlaceName(location.name)) && (location.name.toLowerCase().includes(query)
                || (location.address ?? '').toLowerCase().includes(query) || location.tags.some(tag => tag.includes(query.replace(/^#/, '')))))
            .map(location => ({ location, km: origin ? distanceKm(origin, location) : null }))
            .sort((a, b) => (a.km ?? 0) - (b.km ?? 0) || a.location.name.localeCompare(b.location.name))
            .slice(0, 8)
            .map(({ location, km }) => ({ key: location.id, name: location.name, locationId: location.id,
                detail: [km !== null ? `${label(km)} away` : '', location.address ?? ''].filter(Boolean).join(' · ') }));
        const own = placeKey(typed);
        const already = existingKeys.has(own) || existingNames.has(normalizePlaceName(typed));
        return already ? found : [...found, { key: own, name: typed, detail: 'Add as your own place' }];
    });
    const expanded = $derived(open && choices.length > 0);

    function choose(choice: Choice | undefined) {
        if (!choice || disabled) return;
        onAdd({ key: choice.key, name: choice.name, ...(choice.locationId ? { locationId: choice.locationId } : {}) });
        value = '';
        open = false;
        activeIndex = 0;
    }
    function handleKey(event: KeyboardEvent) {
        if (event.key === 'Escape') { open = false; return; }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            open = true;
            if (choices.length) activeIndex = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        } else if (event.key === 'Enter') {
            event.preventDefault();
            choose(choices[activeIndex]);
        }
    }
</script>

<div class="add-stop">
    <label for={uid}>Add a location</label>
    <input id={uid} role="combobox" aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${uid}-results`}
        aria-activedescendant={expanded ? `${uid}-option-${activeIndex}` : undefined}
        bind:value placeholder="Search shops and places, or type your own" autocomplete="off" {disabled}
        onfocus={() => { open = true; activeIndex = 0; }} onblur={() => open = false}
        oninput={() => { open = true; activeIndex = 0; }} onkeydown={handleKey} />
    <div id={`${uid}-results`} role="listbox" aria-label="Locations to add" hidden={!expanded}>
        {#each choices as choice, index (choice.key)}
            <button id={`${uid}-option-${index}`} type="button" role="option" tabindex="-1" aria-selected={index === activeIndex}
                class:active={index === activeIndex} onmousedown={event => event.preventDefault()} onclick={() => choose(choice)}>
                <span>{choice.name}</span>{#if choice.detail}<small>{choice.detail}</small>{/if}
            </button>
        {/each}
    </div>
</div>

<style>
    .add-stop { margin-top: .8rem; }
    label { display: block; margin-bottom: .4rem; font-weight: 600; }
    input, button { font: inherit; color: var(--text); background: var(--bg2); border: 1px solid var(--border); padding: .65rem; }
    input { width: 100%; box-sizing: border-box; border-radius: 6px; min-height: 44px; }
    [role='listbox'] { margin-top: .3rem; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; max-height: 320px; overflow-y: auto; }
    button { display: flex; flex-direction: column; gap: .15rem; width: 100%; border: 0; border-radius: 0; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
    button + button { border-top: 1px solid var(--border); }
    small { font-size: .8rem; color: var(--text2); }
    button.active, button:hover { background: var(--accent); color: #fff; }
    button.active small, button:hover small { color: #fff; }
</style>
