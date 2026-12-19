<script lang="ts">
    import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
    import { appUrl } from '$lib/urls';
    import TripStopsReport from './TripStopsReport.svelte';
    import { DEFAULT_TRIP_STOP_RADIUS, TRIP_STOP_RADII } from '$lib/tripStopRadius';
    import catalogue from '$lib/locations/melbourne.json';
    import suburbCatalogue from '$lib/locations/melbourne-suburbs.json';
    import { suburbLocations } from '$lib/suburbLocations';
    import { nearbyTaskPills, nearbyListPills, nearbyPillSegments, nearbyPillTags, filterNearbyPillsByTag } from '$lib/nearbyPills';
    import { readNearbyRecentlyModifiedFirst, saveNearbyRecentlyModifiedFirst, readNearbyDontGroupTasks, saveNearbyDontGroupTasks } from '$lib/data';
    import { readLocationOptionalTags, setLocationOptionalTag } from '$lib/data';
    import { addNearbyDayStop, removeNearbyDayStop } from '$lib/data';
    import AddStopPicker from './AddStopPicker.svelte';
    import StopPillText from './StopPillText.svelte';
    import { readNearbyDay, saveNearbyDayOrder, markNearbyStopVisited, clearNearbyStopVisit, startNewNearbyTrip, setNearbyLegsDone, readErrandPlaces, setErrandPlace, readErrandPlaceHistory, forgetErrandPlace } from '$lib/data';
    import { normalizePlaceName, planDayStops, type DayPlan, type DayStop } from '$lib/dayStops';
    import ErrandPlacePicker from './ErrandPlacePicker.svelte';
    import { expandMoveLegs, locationTagChecker, orderMoveLegs, placeTagChecker, sourceItemId } from '$lib/moveLegs';
    import { groupErrands, errandPreview, stopPillErrands } from '$lib/errandGroups';
    import { docState, commitState } from '$lib/yjsStore.svelte';
    import { settings } from '$lib/settings.svelte';
    import { activeNearbySection, buildNearbyIndex, consumeNearbyReturnSnapshot, saveNearbyReturnSnapshot, type NearbyReturnSnapshot, type NearbySectionId } from '$lib/nearbyIndex';
    import { updateList, readFolders, readLists, readAllItems, readListFolders, readCustomLocations, saveCustomLocation, deleteCustomLocation, mergeCustomLocations, readStartingLocation, saveStartingLocation, readNearbyLocationFilterEnabled, saveNearbyLocationFilterEnabled, readHotSuburbIds, saveHotSuburbIds, readNearbyPreviewLimit, saveNearbyPreviewLimit, isItemDone, readNearbyChecklist, nearbyItemFingerprint, rememberNearbyChecklist, dismissNearbyChecklist, setNearbyTodoDone, readPausedErrandTags, setErrandTagPaused, readPausedErrandItemIds, setErrandItemPaused } from '$lib/data';
    import { formatCustomLocationsText, parseCustomLocationsText } from '$lib/customLocationsText';
    import { activeLocations, collectErrands, effectiveStartingFilter, nearbyStops, isErrandPaused, isLocationOptionalErrand, locationOptionalTag, type NearbyStop, type Errand } from '$lib/nearbyErrands';
    import { distanceKm, availableLocationTags, matchingLocationTags, validCoordinates, normalizeLocationTag, type Coordinates, type RetailLocation } from '$lib/retailLocations';
    import ConfirmDialog from './ConfirmDialog.svelte';
    import HelpText from './HelpText.svelte';
    import HotSuburbsScreen from './HotSuburbsScreen.svelte';
    import { suburbById } from '$lib/hotSuburbs';
    import type { Suburb } from '$lib/suburbSearch';
    import { isChecklistDismissed } from '$lib/nearbyChecklist';
    import { listFolderPathLabel } from '$lib/listFolders';
    import { findInclusionSources, collectIncludedErrands } from '$lib/includedErrands';
    import BillsInclude from './BillsInclude.svelte';
    import CalendarInclude from './CalendarInclude.svelte';
    import type { BillSection } from '$lib/billsInclude';
    import type { CalendarSection } from '$lib/calendarInclude';

    let { onBack, onOpenList, onOpenItem, reportRadius, reportContent, initialSection }: { onBack?: () => void; onOpenList?: (listId: string) => void; onOpenItem?: (listId: string, itemId: string) => void; reportRadius?: number; reportContent?: Snippet<[DayPlan, boolean, string[]]>; initialSection?: NearbySectionId } = $props();
    const restoredReturn = untrack(() => reportRadius === undefined ? consumeNearbyReturnSnapshot() : null);
    const initialStartSection = untrack(() => reportRadius === undefined ? initialSection : undefined);
    function openPill(pill: ReturnType<typeof nearbyListPills>[number]) {
        if (pill.id.startsWith('list:')) onOpenList?.(pill.list.id);
        else onOpenItem?.(pill.list.id, pill.errands[0].inclusion?.sourceItemId ?? pill.errands[0].item.id);
    }
    function openErrand(errand: Errand) {
        onOpenItem?.(errand.list.id, errand.inclusion?.sourceItemId ?? sourceItemId(errand));
    }
    function captureReturnSnapshot(stopKey?: string) {
        saveNearbyReturnSnapshot({
            scrollTop: mainEl?.scrollTop ?? 0,
            rearrangeView,
            activeSection,
            ...(stopKey ? { stopKey } : {}),
            expandedStopKeys,
            openDetails: {
                paused: showPaused,
                alternatives: showAlternatives,
                locations: showLocations,
                locationFree: showLocationFree,
                availableTags: showAvailableTags,
                settings: showSettings
            }
        });
    }
    function navigateToPill(pill: ReturnType<typeof nearbyListPills>[number]) {
        captureReturnSnapshot();
        openPill(pill);
    }
    function navigateToErrand(errand: Errand, stopKey?: string) {
        captureReturnSnapshot(stopKey);
        openErrand(errand);
    }
    function navigateToList(listId: string) {
        captureReturnSnapshot();
        onOpenList?.(listId);
    }
    let billsInclude = $state<BillsInclude>();
    let calendarInclude = $state<CalendarInclude>();
    const inclusionSources = $derived.by(() => {
        void docState.version;
        return commitState.isHistorical ? [] : findInclusionSources(readAllItems(), readLists(), readFolders());
    });
    // Primitive keys keep the include components' effects stable when unrelated
    // Yjs/checklist changes rebuild the source objects with identical sections.
    const billSectionsKey = $derived([...new Set(inclusionSources.flatMap(source => source.bills))].sort().join(','));
    const calendarSectionsKey = $derived([...new Set(inclusionSources.flatMap(source => source.calendar))].sort().join(','));
    const includedBillSections = $derived(billSectionsKey ? billSectionsKey.split(',') as BillSection[] : []);
    const includedCalendarSections = $derived(calendarSectionsKey ? calendarSectionsKey.split(',') as CalendarSection[] : []);
    const includeStatuses = $derived([billsInclude?.status(), calendarInclude?.status()].filter(status => status !== undefined));
    const includesLoading = $derived(includeStatuses.some(status => status.loading || status.refreshing));
    const includeErrors = $derived(includeStatuses.flatMap(status => status.error ? [status.error] : []));
    async function refreshIncludes() {
        await Promise.all([billsInclude?.refresh(), calendarInclude?.refresh()]);
    }
    const savedLocation = $derived.by(() => { void docState.version; return readStartingLocation(); });
    const listFoldersById = $derived.by(() => { void docState.version; return new Map(readListFolders().map(folder => [folder.id, folder])); });
    /** The list name, followed by the folders inside it that hold the item. */
    function errandLocation(errand: Errand): string {
        const inside = listFolderPathLabel(listFoldersById, errand.item.listFolderId);
        return inside ? `${errand.list.name} › ${inside}` : errand.list.name;
    }
    const useBuiltInLocations = $derived(settings.useBuiltInMelbourneLocations);
    const locationFilterEnabled = $derived.by(() => { void docState.version; return readNearbyLocationFilterEnabled(); });
    const startingState = $derived(effectiveStartingFilter(savedLocation, locationFilterEnabled, useBuiltInLocations));
    const effectiveFilterEnabled = $derived(startingState.filterEnabled);
    const effectiveSavedLocation = $derived(startingState.location);
    const origin = $derived<Coordinates | null>(effectiveFilterEnabled && effectiveSavedLocation ? { latitude: effectiveSavedLocation.latitude, longitude: effectiveSavedLocation.longitude } : null);
    const originLabel = $derived(effectiveSavedLocation ? effectiveSavedLocation.source === 'gps' ? 'Last GPS location' : effectiveSavedLocation.source === 'suburb' ? `${effectiveSavedLocation.label} · approximate suburb centre` : `${effectiveSavedLocation.label} · saved location` : '');
    const accuracy = $derived(effectiveSavedLocation?.accuracy ?? null);
    let locating = $state(false);
    let locationError = $state('');
    let showLocationDetails = $state(false);
    let radius = $state(DEFAULT_TRIP_STOP_RADIUS);
    const tripRadius = $derived(reportRadius ?? radius);
    const previewLimit = $derived.by(() => { void docState.version; return readNearbyPreviewLimit(); });
    const recentlyModifiedFirst = $derived.by(() => { void docState.version; return readNearbyRecentlyModifiedFirst(); });
    const dontGroupTasks = $derived.by(() => { void docState.version; return readNearbyDontGroupTasks(); });
    const groupInherited = $derived(!dontGroupTasks);
    function toggleRecentlyModifiedFirst() {
        if (!commitState.isHistorical) saveNearbyRecentlyModifiedFirst(!recentlyModifiedFirst);
    }
    function toggleDontGroupTasks(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        if (!commitState.isHistorical) saveNearbyDontGroupTasks(input.checked);
        input.checked = dontGroupTasks;
    }
    function setPreviewLimit(event: Event) {
        const input = event.currentTarget as HTMLSelectElement;
        if (!commitState.isHistorical) saveNearbyPreviewLimit(Number(input.value));
        input.value = String(previewLimit);
    }
    let showHotSuburbs = $state(false);
    const hotSuburbIds = $derived.by(() => { void docState.version; return readHotSuburbIds(); });
    const hotSuburbs = $derived(useBuiltInLocations ? hotSuburbIds.flatMap(id => { const suburb = suburbById.get(id); return suburb ? [suburb] : []; }) : []);
    let showLocations = $state(restoredReturn?.openDetails.locations ?? false);
    let locationsMode = $state<'form' | 'text'>('form');
    let locationsText = $state('');
    let locationsTextError = $state('');
    let locationsTextStatus = $state('');
    let locationsCopied = $state(false);
    let copyTimer: ReturnType<typeof setTimeout> | null = null;
    let name = $state('');
    let address = $state('');
    let tags = $state('');
    let latitude = $state('');
    let longitude = $state('');
    let startingPoint = $state(false);
    let editingId = $state<string | null>(null);
    let formError = $state('');
    let deleteTarget = $state<RetailLocation | null>(null);
    let requestVersion = 0;
    let highlightTimer: ReturnType<typeof setTimeout> | null = null;
    onDestroy(() => {
        requestVersion++;
        if (highlightTimer) clearTimeout(highlightTimer);
        if (copyTimer) clearTimeout(copyTimer);
    });
    const startingLocationKey = $derived(JSON.stringify([effectiveSavedLocation, effectiveFilterEnabled]));

    $effect(() => {
        // Restore local persistence and follow remote updates without writing defaults back to Yjs.
        void startingLocationKey;
        requestVersion++;
        locating = false;
    });

    const customLocations = $derived.by(() => { void docState.version; return readCustomLocations(); });
    const locationOptionalTags = $derived.by(() => { void docState.version; return readLocationOptionalTags(); });
    let newOptionalTag = $state('');
    let optionalTagError = $state('');
    function addOptionalTag() {
        if (commitState.isHistorical) return;
        optionalTagError = '';
        try {
            setLocationOptionalTag(newOptionalTag, true);
            newOptionalTag = '';
        } catch (error) {
            optionalTagError = error instanceof Error ? error.message : 'Could not add hashtag.';
        }
    }
    function removeOptionalTag(tag: string) {
        if (!commitState.isHistorical) setLocationOptionalTag(tag, false);
    }
    const customStartingPoints = $derived(customLocations.filter(location => location.startingPoint === true));
    const locations = $derived(activeLocations(customLocations, useBuiltInLocations));
    const availableTags = $derived.by(() => {
        const tags = availableLocationTags(locations);
        for (const tag of locationOptionalTags) {
            if (!tags.some(entry => entry.tag === tag)) tags.push({ tag, count: 0 });
        }
        return tags.sort((a, b) => a.tag.localeCompare(b.tag));
    });
    let tagQuery = $state('');
    let showAllTags = $state(false);
    let selectedTag = $state<string | null>(null);
    const activeSelectedTag = $derived(selectedTag && availableTags.some(entry => entry.tag === selectedTag) ? selectedTag : null);
    let tagLocationsPanel = $state<HTMLElement>();
    let nearbySectionEl = $state<HTMLElement>();
    let filterSectionEl = $state<HTMLElement>();
    let choosePlaceEl = $state<HTMLElement>();
    let tasksSectionEl = $state<HTMLElement>();
    let pausedSectionEl = $state<HTMLDetailsElement>();
    let alternativesSectionEl = $state<HTMLDetailsElement>();
    let locationsSectionEl = $state<HTMLDetailsElement>();
    let locationFormEl = $state<HTMLElement>();
    let locationNameInput = $state<HTMLInputElement>();
    let locationFreeSectionEl = $state<HTMLDetailsElement>();
    let availableTagsSectionEl = $state<HTMLDetailsElement>();
    let settingsSectionEl = $state<HTMLDetailsElement>();
    let indexBarEl = $state<HTMLElement>();
    let showPaused = $state(restoredReturn?.openDetails.paused ?? false);
    let showAlternatives = $state(restoredReturn?.openDetails.alternatives ?? false);
    let showLocationFree = $state(restoredReturn?.openDetails.locationFree ?? false);
    let showAvailableTags = $state(restoredReturn?.openDetails.availableTags ?? false);
    let showSettings = $state(restoredReturn?.openDetails.settings ?? false);
    let activeSection = $state<NearbySectionId>(restoredReturn?.activeSection ?? initialStartSection ?? 'nearby');
    let highlightedTarget = $state<string | null>(null);
    let suppressSpyUntil = 0;

    function pulseHighlight(key: string) {
        if (highlightTimer) clearTimeout(highlightTimer);
        highlightedTarget = null;
        queueMicrotask(() => {
            highlightedTarget = key;
            highlightTimer = setTimeout(() => {
                if (highlightedTarget === key) highlightedTarget = null;
                highlightTimer = null;
            }, 1100);
        });
    }
    function jumpToElement(el: HTMLElement | undefined) {
        if (!el) return;
        if (mainEl) {
            const top = el.getBoundingClientRect().top - mainEl.getBoundingClientRect().top + mainEl.scrollTop - 8;
            mainEl.scrollTop = Math.max(0, top);
        } else {
            el.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }
    function scrollIndexChipIntoView(id: NearbySectionId) {
        const chip = indexBarEl?.querySelector<HTMLElement>(`[data-index-id="${id}"]`);
        chip?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
    function sectionElement(id: NearbySectionId): HTMLElement | undefined {
        switch (id) {
            case 'nearby': return nearbySectionEl;
            case 'filter': return filterSectionEl;
            case 'choose-place': return choosePlaceEl;
            case 'trip-stops': return todaysStopsEl;
            case 'tasks': return tasksSectionEl;
            case 'paused': return pausedSectionEl;
            case 'alternatives': return alternativesSectionEl;
            case 'locations': return locationsSectionEl;
            case 'location-free': return locationFreeSectionEl;
            case 'hashtags': return availableTagsSectionEl;
            case 'settings': return settingsSectionEl;
        }
    }
    async function jumpToSection(id: NearbySectionId) {
        if (id === 'paused') showPaused = true;
        else if (id === 'alternatives') showAlternatives = true;
        else if (id === 'locations') showLocations = true;
        else if (id === 'location-free') showLocationFree = true;
        else if (id === 'hashtags') showAvailableTags = true;
        else if (id === 'settings') showSettings = true;
        await tick();
        suppressSpyUntil = Date.now() + 150;
        if (id === 'nearby' && mainEl) mainEl.scrollTop = 0;
        else jumpToElement(sectionElement(id));
        activeSection = id;
        scrollIndexChipIntoView(id);
        pulseHighlight(id);
    }
    function jumpToTop() {
        suppressSpyUntil = Date.now() + 150;
        if (mainEl) mainEl.scrollTop = 0;
        activeSection = 'nearby';
        scrollIndexChipIntoView('nearby');
    }
    function restoreReturnScroll(snapshot: NearbyReturnSnapshot) {
        if (!mainEl) return;
        const maxScroll = Math.max(0, mainEl.scrollHeight - mainEl.clientHeight);
        mainEl.scrollTop = Math.min(Math.max(0, snapshot.scrollTop), maxScroll);
        if (snapshot.stopKey) {
            const target = [...mainEl.querySelectorAll<HTMLElement>('[data-stop-key]')].find(el => el.dataset.stopKey === snapshot.stopKey);
            if (target) {
                const containerRect = mainEl.getBoundingClientRect();
                const targetRect = target.getBoundingClientRect();
                const visible = targetRect.bottom > containerRect.top + 8 && targetRect.top < containerRect.bottom - 8;
                if (!visible) jumpToElement(target);
            } else if (todaysStopsEl && snapshot.scrollTop === 0) {
                jumpToElement(todaysStopsEl);
            }
        }
        activeSection = snapshot.activeSection;
        scrollIndexChipIntoView(snapshot.activeSection);
    }
    onMount(() => {
        if (!restoredReturn) {
            if (initialStartSection && initialStartSection !== 'nearby') {
                void jumpToSection(initialStartSection);
            }
            return;
        }
        suppressSpyUntil = Date.now() + 250;
        void tick().then(() => {
            restoreReturnScroll(restoredReturn);
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => restoreReturnScroll(restoredReturn));
            }
        });
    });
    const selectedTagLocations = $derived(activeSelectedTag ? locations.filter(location => matchingLocationTags([activeSelectedTag], location).length > 0)
        .sort((a, b) => a.name.localeCompare(b.name) || (a.address ?? '').localeCompare(b.address ?? '')) : []);
    async function selectTag(tag: string) {
        selectedTag = tag;
        showAvailableTags = true;
        await tick();
        jumpToElement(tagLocationsPanel);
        pulseHighlight('tag-locations');
    }
    const matchingTags = $derived(availableTags.filter(entry => entry.tag.includes(normalizeLocationTag(tagQuery).replace(/[^\w]/g, ''))));
    const visibleTags = $derived(tagQuery.trim() || showAllTags ? matchingTags : [...matchingTags].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, 12));
    const pausedTags = $derived.by(() => { void docState.version; return readPausedErrandTags(); });
    const pausedItemIds = $derived.by(() => { void docState.version; return readPausedErrandItemIds(); });
    const checklistStates = $derived.by(() => { void docState.version; return readNearbyChecklist(); });
    const candidates = $derived.by(() => {
        void docState.version;
        const folders = readFolders();
        const folderById = new Map(folders.map(folder => [folder.id, folder]));
        const included = collectIncludedErrands(inclusionSources, {
            bills: section => billsInclude?.nearbyEntries(section) ?? [],
            calendar: section => calendarInclude?.nearbyEntries(section) ?? []
        }, folders, locations);
        return [...collectErrands(readAllItems(), readLists(), folders, true, locations), ...included].map(errand => {
            const folder = folderById.get(errand.list.folderId);
            const done = !errand.item.note && isItemDone(errand.item, folder);
            const fingerprint = nearbyItemFingerprint(errand.item, errand.list, folder);
            const state = checklistStates[errand.item.id];
            return { errand, done, fingerprint, state, itemPaused: pausedItemIds.includes(errand.item.id), paused: isErrandPaused(errand, pausedTags, pausedItemIds), hidden: isChecklistDismissed(state, fingerprint, done) };
        });
    });
    const errands = $derived(candidates.filter(row => !row.done && !row.hidden && !row.paused).map(row => row.errand));
    const supportedErrands = $derived(errands.filter(errand => locations.some(location => matchingLocationTags(errand.tags, location).length > 0)));
    const supportedIds = $derived(new Set(supportedErrands.map(errand => errand.item.id)));
    const checklist = $derived(candidates.filter(row => !row.hidden && !row.paused && (row.done ? !!row.state : supportedIds.has(row.errand.item.id) || isLocationOptionalErrand(row.errand) || !!row.state)));
    const checklistGroups = $derived(groupErrands(checklist, groupInherited).sort((a, b) => Number(b.rows.some(row => nearbyIds.has(row.errand.item.id))) - Number(a.rows.some(row => nearbyIds.has(row.errand.item.id)))));
    const pausedErrands = $derived(candidates.filter(row => !row.done && !row.hidden && row.paused));
    const pausedGroups = $derived(groupErrands(pausedErrands, groupInherited));
    function pauseTag(tag: string, paused: boolean) {
        if (!commitState.isHistorical) setErrandTagPaused(tag, paused);
    }
    function pauseItem(id: string, paused: boolean) {
        if (!commitState.isHistorical) setErrandItemPaused(id, paused);
    }
    const completedChecklist = $derived(checklist.filter(row => row.done));
    const stops = $derived(!effectiveFilterEnabled || origin ? nearbyStops(locations, origin, radius, errands) : []);
    let showHashtagGrouping = $state(false);
    let selectedNearbyTag = $state<string | null>(null);
    const nearbyPills = $derived(nearbyListPills(stops, errands, previewLimit, recentlyModifiedFirst, groupInherited));
    const nearbyTags = $derived(nearbyPillTags(nearbyPills));
    const activeNearbyTag = $derived(selectedNearbyTag && nearbyTags.includes(selectedNearbyTag) ? selectedNearbyTag : null);
    const visibleNearbyPills = $derived(showHashtagGrouping ? filterNearbyPillsByTag(nearbyPills, activeNearbyTag) : nearbyPills);
    const nearbyIds = $derived(new Set(nearbyTaskPills(stops, errands).map(pill => pill.errand.item.id)));
    const locationIds = $derived(new Set(stops.flatMap(stop => stop.errands.map(errand => errand.item.id))));
    // The trip has no time basis: it lasts until you start a new one.
    const nearbyDay = $derived.by(() => { void docState.version; return readNearbyDay(); });
    const errandPlaces = $derived.by(() => { void docState.version; return readErrandPlaces(); });
    const placeHistory = $derived.by(() => { void docState.version; return readErrandPlaceHistory(); });
    const visitedKeys = $derived(new Set(Object.keys(nearbyDay.visited)));
    // Move errands (`#a -> #b`) take part in the trip as one errand per leg, and non-move
    // errands with multiple location hashtags appear at every tagged place.
    const isPlaceTag = $derived.by(() => { void docState.version; return placeTagChecker(locations); });
    const isLocationTag = $derived(locationTagChecker(locations));
    const tripErrands = $derived(expandMoveLegs(errands, isPlaceTag, nearbyDay.legs ?? {}, isLocationTag));
    const tripStops = $derived(!effectiveFilterEnabled || origin ? nearbyStops(locations, origin, tripRadius, tripErrands) : []);
    const openErrandIds = $derived(new Set([...errands, ...tripErrands].map(errand => errand.item.id)));
    /** Visits this trip, oldest first, with the errands still open that each one ruled out. */
    const tripVisits = $derived(Object.entries(nearbyDay.visited)
        .sort(([, a], [, b]) => a.visitedAt.localeCompare(b.visitedAt))
        .map(([key, visit]) => ({ key, visit, notDone: (visit.errandIds ?? []).filter(id => openErrandIds.has(id)).length })));
    const locationById = $derived(new Map(locations.map(location => [location.id, location])));
    const addedStops = $derived((nearbyDay.added ?? []).map(stop => {
        const location = stop.locationId ? locationById.get(stop.locationId) ?? null : null;
        return { key: stop.key, name: stop.name, location, distanceKm: location && origin ? distanceKm(origin, location) : null };
    }));
    // A place you added yourself covers its errands even outside the radius.
    const stopsForDay = $derived.by(() => {
        const shown = new Set(tripStops.map(stop => stop.location.id));
        const extra = addedStops.flatMap(stop => stop.location && !shown.has(stop.key)
            ? nearbyStops([stop.location], null, tripRadius, tripErrands).map(found => ({ ...found, distanceKm: stop.distanceKm })) : []);
        return [...tripStops, ...extra];
    });
    const dayPlan = $derived(orderMoveLegs(planDayStops({ stops: stopsForDay, errands: tripErrands, isLocationOptional: isLocationOptionalErrand, places: errandPlaces, visits: nearbyDay.visited, order: nearbyDay.order, added: addedStops, customLocations, origin }), stopsForDay, nearbyDay.order, tripErrands));
    /** Where each planned errand or leg is, so a waiting leg can say what it waits for. */
    const plannedStopById = $derived(new Map(dayPlan.stops.flatMap(stop => stop.errands.map(errand => [errand.item.id, stop] as const))));
    const unavailableIds = $derived(new Set(dayPlan.unavailable.map(errand => errand.item.id)));
    const needsPlaceIds = $derived(new Set(dayPlan.needsPlace.map(errand => errand.item.id)));
    function legWaitLabel(errand: Errand): string {
        const leg = errand.leg;
        if (!leg || leg.active) return '';
        const before = `${leg.sourceId}~leg${leg.index}`;
        const stop = plannedStopById.get(before);
        if (stop) return `After ${stop.name}${stop.visitNumber ? ` (visit ${stop.visitNumber})` : ''}`;
        if (unavailableIds.has(before)) return `Blocked: leg ${leg.index} has no matching place`;
        if (needsPlaceIds.has(before)) return `After you choose a place for leg ${leg.index}`;
        return `After leg ${leg.index}`;
    }
    function finishLeg(errand: Errand) {
        const leg = errand.leg;
        if (!leg || !leg.active || commitState.isHistorical) return;
        if (leg.index + 1 >= leg.count) {
            setNearbyTodoDone(leg.sourceId, true);
            setNearbyLegsDone(leg.sourceId, 0);
        } else setNearbyLegsDone(leg.sourceId, leg.index + 1);
    }
    function undoLeg(errand: Errand) {
        const leg = errand.leg;
        if (leg && leg.index > 0 && !commitState.isHistorical) setNearbyLegsDone(leg.sourceId, leg.index - 1);
    }
    let rearrangeView = $state(restoredReturn?.rearrangeView ?? true);
    let expandedStopKeys = $state<Record<string, boolean>>({ ...(restoredReturn?.expandedStopKeys ?? {}) });
    const allStopPillsExpanded = $derived(dayPlan.stops.length > 0 && dayPlan.stops.every(stop => expandedStopKeys[stop.key] === true));
    function toggleStopPillExpanded(key: string) {
        expandedStopKeys = { ...expandedStopKeys, [key]: !expandedStopKeys[key] };
    }
    function toggleAllStopPillsExpanded() {
        expandedStopKeys = allStopPillsExpanded ? {} : Object.fromEntries(dayPlan.stops.map(stop => [stop.key, true]));
    }
    /** The distance filter is on but no starting point is chosen yet. */
    const needsOrigin = $derived(effectiveFilterEnabled && !origin);
    const dayStopKeys = $derived(new Set([...dayPlan.stops.map(stop => stop.key), ...visitedKeys]));
    const dayStopNames = $derived(new Set(dayPlan.stops.map(stop => normalizePlaceName(stop.name))));
    /** Extra place suggestions beyond the current hashtag's own history: current stops, custom locations, and other hashtags' history. */
    const sharedPlaceSuggestions = $derived.by(() => [
        ...dayPlan.stops.map(stop => stop.name),
        ...customLocations.map(location => location.name),
        ...Object.values(placeHistory).flat()
    ]);
    function addStop(stop: { key: string; name: string; locationId?: string }) {
        if (!commitState.isHistorical) addNearbyDayStop(stop, dayPlan.stops.map(planned => planned.key));
    }
    function removeStop(key: string) {
        if (!commitState.isHistorical) removeNearbyDayStop(key);
    }
    let mainEl = $state<HTMLElement>();
    /** Items with something not planned: an errand, or any remaining leg/place of one. */
    const unplannedSourceIds = $derived(new Set([...dayPlan.needsPlace, ...dayPlan.unavailable].map(sourceItemId)));
    const errandGroupsAll = $derived(groupErrands(errands.map(errand => ({ errand })), groupInherited));
    const coveredCount = $derived(errandGroupsAll.filter(group => group.rows.every(row => !unplannedSourceIds.has(row.errand.item.id))).length);
    const needsPlaceGroups = $derived(groupErrands(dayPlan.needsPlace.map(errand => ({ errand })), groupInherited));
    let editingPlaceId = $state<string | null>(null);
    function placeTag(errand: Errand): string { return locationOptionalTag(errand) ?? 'errand'; }
    function startChangePlace(errand: Errand) {
        if (commitState.isHistorical) return;
        editingPlaceId = editingPlaceId === errand.item.id ? null : errand.item.id;
    }
    function choosePlace(rows: readonly { errand: Errand }[], place: string) {
        if (commitState.isHistorical) return;
        for (const { errand } of rows) setErrandPlace(errand.item.id, place, placeTag(errand));
        if (editingPlaceId && rows.some(row => row.errand.item.id === editingPlaceId)) editingPlaceId = null;
    }
    function clearPlace(errand: Errand) {
        if (commitState.isHistorical) return;
        setErrandPlace(errand.item.id, null);
        if (editingPlaceId === errand.item.id) editingPlaceId = null;
    }
    function forgetPlace(tag: string, place: string) {
        if (!commitState.isHistorical) forgetErrandPlace(tag, place);
    }
    function markVisited(stop: DayStop) {
        // A leg still waiting for an earlier one could not be done here, so it is not ruled out.
        if (!commitState.isHistorical) markNearbyStopVisited(stop.repeatOf ?? stop.key, stop.name, stop.errands.filter(errand => !errand.leg || errand.leg.active).flatMap(errand => errand.coveredIds ?? [errand.item.id]));
    }
    function undoVisit(key: string) {
        if (!commitState.isHistorical) clearNearbyStopVisit(key);
    }
    function newTrip() {
        if (commitState.isHistorical) return;
        if (confirm('Start a new trip? This clears visited places, stops you added and your stop order.')) startNewNearbyTrip();
    }
    /** How long ago, for display only: the plan never acts on it. */
    function visitAge(iso: string): string {
        const when = new Date(iso);
        const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(when).setHours(0, 0, 0, 0)) / 86_400_000);
        if (days <= 0) return when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return days === 1 ? 'yesterday' : `${days} days ago`;
    }
    function placeDirections(name: string) {
        return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}`;
    }
    let dayStopList = $state<HTMLElement>();
    let todaysStopsEl = $state<HTMLElement>();
    const indexItems = $derived(buildNearbyIndex({
        needsPlace: needsPlaceGroups.length,
        stops: dayPlan.stops.length,
        tasks: checklistGroups.length,
        paused: pausedGroups.length,
        hasPaused: pausedTags.length > 0 || pausedErrands.length > 0,
        alternatives: dayPlan.alternatives.length,
        locations: customLocations.length,
        locationFree: locationOptionalTags.length
    }));
    function updateActiveSection() {
        if (!mainEl || Date.now() < suppressSpyUntil) return;
        const containerTop = mainEl.getBoundingClientRect().top;
        const atBottom = mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight <= 4;
        const tops: Partial<Record<NearbySectionId, number>> = {};
        for (const item of indexItems) {
            const el = sectionElement(item.id);
            if (el) tops[item.id] = el.getBoundingClientRect().top - containerTop;
        }
        const current = activeNearbySection(indexItems, tops, atBottom);
        if (activeSection !== current) {
            activeSection = current;
            scrollIndexChipIntoView(current);
        }
    }
    let dragKey = $state<string | null>(null);
    let overKey = $state<string | null>(null);
    let dragPointer: number | null = null;
    function startStopDrag(event: PointerEvent, key: string) {
        if (!event.isPrimary || event.button !== 0 || commitState.isHistorical) return;
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        dragPointer = event.pointerId;
        dragKey = key;
        overKey = key;
    }
    function stopDragOver(event: PointerEvent) {
        if (event.pointerId !== dragPointer) return;
        event.preventDefault();
        const card = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-stop-key]');
        if (card && dayStopList?.contains(card)) overKey = card.dataset.stopKey ?? null;
    }
    function moveStop(from: number, to: number) {
        const keys = dayPlan.stops.map(stop => stop.key);
        if (from < 0 || to < 0 || from >= keys.length || to >= keys.length || from === to || commitState.isHistorical) return;
        const [key] = keys.splice(from, 1);
        keys.splice(to, 0, key);
        saveNearbyDayOrder(keys);
    }
    function finishStopDrag(event: PointerEvent) {
        if (event.pointerId !== dragPointer) return;
        const keys = dayPlan.stops.map(stop => stop.key);
        moveStop(keys.indexOf(dragKey ?? ''), keys.indexOf(overKey ?? ''));
        cancelStopDrag();
    }
    function cancelStopDrag() {
        dragPointer = null;
        dragKey = null;
        overKey = null;
    }

    $effect(() => {
        if (reportRadius !== undefined || commitState.isHistorical) return;
        rememberNearbyChecklist(checklist.filter(row => !row.done).map(row => ({ id: row.errand.item.id, fingerprint: row.fingerprint })));
    });

    function dismissTask(id: string) {
        if (commitState.isHistorical) return;
        const row = checklist.find(row => row.errand.item.id === id);
        if (row) dismissNearbyChecklist([{ id, fingerprint: row.fingerprint }]);
    }
    function clearCompletedTasks() {
        if (commitState.isHistorical) return;
        dismissNearbyChecklist(completedChecklist.map(row => ({ id: row.errand.item.id, fingerprint: row.fingerprint })));
    }
    function setTaskDone(id: string, checked: boolean) {
        if (!commitState.isHistorical) setNearbyTodoDone(id, checked);
    }
    function setGroupDone(id: string, done: boolean) {
        if (!commitState.isHistorical) updateList(id, { done });
    }
    const customIds = $derived(new Set(customLocations.map(location => location.id)));

    function useGps() {
        if (commitState.isHistorical) return;
        if (!navigator.geolocation) { locationError = 'This browser does not support location. Choose a starting location below.'; return; }
        const version = ++requestVersion;
        locating = true;
        locationError = '';
        navigator.geolocation.getCurrentPosition(position => {
            if (version !== requestVersion || commitState.isHistorical) return;
            saveStartingLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude,
                source: 'gps', label: 'Last GPS location', accuracy: position.coords.accuracy, updatedAt: new Date().toISOString() });
            locating = false;
        }, error => {
            if (version !== requestVersion) return;
            locating = false;
            locationError = error.code === 1 ? 'Location permission was denied. Choose a starting location below, or enable location access in your browser.' : 'Could not get your location. Try again or choose a starting location below.';
        }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    }

    function selectNoFilter() {
        if (commitState.isHistorical) return;
        requestVersion++;
        locating = false;
        locationError = '';
        saveNearbyLocationFilterEnabled(false);
        showLocations = false;
        showLocationDetails = false;
    }

    function selectSuburb(suburb: Suburb) {
        if (commitState.isHistorical) return;
        requestVersion++;
        locating = false;
        locationError = '';
        saveStartingLocation({ latitude: suburb.latitude, longitude: suburb.longitude,
            source: 'suburb', label: suburb.name, accuracy: null, updatedAt: new Date().toISOString() });
    }

    function selectCustomLocation(id: string) {
        if (commitState.isHistorical) return;
        const location = readCustomLocations().find(location => location.id === id);
        if (!location || location.startingPoint !== true) {
            locationError = 'This location is no longer available as a starting point. Choose another starting point.';
            return;
        }
        requestVersion++;
        locating = false;
        locationError = '';
        saveStartingLocation({ latitude: location.latitude, longitude: location.longitude,
            source: 'custom', customLocationId: location.id, label: location.name, accuracy: null, updatedAt: new Date().toISOString() });
        showLocations = false;
        showLocationDetails = true;
    }

    function saveHotSuburbs(ids: string[]) {
        if (commitState.isHistorical) return;
        saveHotSuburbIds(ids);
        showHotSuburbs = false;
    }

    function clearForm() {
        editingId = null; name = ''; address = ''; tags = ''; latitude = ''; longitude = ''; startingPoint = false; formError = '';
    }
    async function editLocation(location: RetailLocation) {
        editingId = location.id; name = location.name; address = location.address ?? '';
        tags = location.tags.map(tag => '#' + tag).join(' ');
        startingPoint = location.startingPoint === true;
        latitude = String(location.latitude); longitude = String(location.longitude); formError = '';
        locationsMode = 'form';
        showLocations = true;
        await tick();
        jumpToElement(locationFormEl ?? locationsSectionEl);
        pulseHighlight('location-form');
        locationNameInput?.focus({ preventScroll: true });
    }
    function setLocationsMode(mode: 'form' | 'text') {
        locationsMode = mode;
        locationsTextError = '';
        locationsTextStatus = '';
        if (mode === 'text') locationsText = formatCustomLocationsText(customLocations);
    }
    function resetLocationsText() {
        locationsText = formatCustomLocationsText(customLocations);
        locationsTextError = '';
        locationsTextStatus = '';
    }
    function reloadLocationsFromText() {
        if (commitState.isHistorical) return;
        locationsTextError = '';
        locationsTextStatus = '';
        try {
            const parsed = parseCustomLocationsText(locationsText);
            if (parsed.length === 0) {
                locationsTextError = 'Enter at least one location to reload.';
                return;
            }
            const { added, updated } = mergeCustomLocations(parsed);
            locationsText = formatCustomLocationsText(readCustomLocations());
            const parts = [];
            if (added) parts.push(`${added} added`);
            if (updated) parts.push(`${updated} updated`);
            locationsTextStatus = `Reloaded: ${parts.join(', ')}.`;
        } catch (error) {
            locationsTextError = error instanceof Error ? error.message : 'Could not reload locations.';
        }
    }
    async function copyLocationsText() {
        try {
            await navigator.clipboard?.writeText(locationsText);
            locationsCopied = true;
            if (copyTimer) clearTimeout(copyTimer);
            copyTimer = setTimeout(() => { locationsCopied = false; copyTimer = null; }, 1500);
        } catch {
            locationsTextError = 'Could not copy to clipboard. Select the text manually to copy.';
        }
    }
    function saveLocation() {
        if (commitState.isHistorical) return;
        formError = '';
        if (!latitude.trim() || !longitude.trim()) { formError = 'Enter both latitude and longitude, or use your current location.'; return; }
        const coordinates = { latitude: Number(latitude), longitude: Number(longitude) };
        if (!validCoordinates(coordinates)) { formError = 'Enter a latitude from −90 to 90 and longitude from −180 to 180.'; return; }
        try {
            saveCustomLocation({ id: editingId ?? 'custom-' + crypto.randomUUID(), name, address: address.trim(), tags: tags.trim().split(/[\s,]+/).filter(Boolean).map(normalizeLocationTag), startingPoint, ...coordinates });
            clearForm();
        } catch (error) { formError = error instanceof Error ? error.message : 'Could not save the location.'; }
    }
    function removeLocation() {
        if (!deleteTarget || commitState.isHistorical) return;
        deleteCustomLocation(deleteTarget.id);
        if (editingId === deleteTarget.id) clearForm();
        deleteTarget = null;
    }
    function directions(location: RetailLocation) {
        const destination = location.coordinateAccuracy === 'suburb' && location.address ? location.address : `${location.latitude},${location.longitude}`;
        return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
    }
    function distanceLabel(km: number) { return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`; }
</script>

{#if includedBillSections.length}<BillsInclude bind:this={billsInclude} sections={includedBillSections} displaySections={[]} />{/if}
{#if includedCalendarSections.length}<CalendarInclude bind:this={calendarInclude} sections={includedCalendarSections} displaySections={[]} />{/if}

{#snippet groupCheckbox(list: Errand['list'])}
    <input class="group-checkbox" type="checkbox" checked={list.done} disabled={commitState.isHistorical}
        aria-label={`Completed list: ${list.name}`} title="Complete this list; individual task checkboxes stay unchanged"
        onchange={(event) => setGroupDone(list.id, event.currentTarget.checked)} />
{/snippet}

{#snippet errandGroup(group: { id: string; list: Errand['list']; rows: { errand: Errand }[] }, children: Snippet)}
    {#if group.id.startsWith('list:') && group.rows.length > 1}
        <li class="group-row">{@render groupCheckbox(group.list)}<details class="errand-group"><summary><strong>{group.list.name}</strong><span>{errandPreview(group.rows.map(row => row.errand), previewLimit)}</span></summary>
            <ul>{@render children()}</ul>
        </details></li>
    {:else}
        {@render children()}
    {/if}
{/snippet}

{#snippet stopCard(stop: NearbyStop)}
                <article class="stop">
                    <div class="stop-heading"><div><h2>{stop.location.name}</h2>{#if stop.distanceKm !== null || stop.location.address}<p>{#if stop.distanceKm !== null}{distanceLabel(stop.distanceKm)} away{stop.location.address ? ' · ' : ''}{/if}{stop.location.address ?? ''}</p>{/if}{#if stop.location.coordinateAccuracy === 'shopping-centre'}<HelpText label="Help with shopping centre coordinates"><p>Directions use the shopping centre location.</p></HelpText>{:else if stop.location.coordinateAccuracy === 'suburb'}<HelpText label="Help with approximate suburb coordinates"><p>Approximate suburb location. Check the destination before travelling.</p></HelpText>{/if}</div><a href={directions(stop.location)} target="_blank" rel="noopener noreferrer">Directions ↗</a></div>
                    <p class="match-count">{groupErrands(stop.errands.map(errand => ({ errand })), groupInherited).length} errands · {stop.errands.length} tasks</p>
                    <ul class="errand-groups">{#each groupErrands(stop.errands.map(errand => ({ errand })), groupInherited) as group (group.id)}
                        {#snippet errandRows()}
                            {#each group.rows as row (row.errand.item.id)}<li><button class="errand" onclick={() => navigateToErrand(row.errand)}><span>{row.errand.item.name}</span></button></li>{/each}
                        {/snippet}
                        {@render errandGroup(group, errandRows)}
                    {/each}</ul>
                    {#if !customIds.has(stop.location.id) && stop.location.source}<a class="source" href={stop.location.source} target="_blank" rel="noopener noreferrer">Location source ↗</a>{/if}
                </article>
{/snippet}

{#snippet stopDragHandle(stop: DayStop, index: number)}
<button class="drag-handle" disabled={dayPlan.stops.length < 2 || commitState.isHistorical} aria-label={`Reorder ${stop.name}`} title="Drag to reorder, or use the arrow keys"
                            onpointerdown={(event) => startStopDrag(event, stop.key)} onpointermove={stopDragOver} onpointerup={finishStopDrag}
                            onpointercancel={cancelStopDrag} onlostpointercapture={cancelStopDrag}
                            onkeydown={(event) => { if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); moveStop(index, index + (event.key === 'ArrowUp' ? -1 : 1)); } }}>
                            <svg width="18" height="22" viewBox="0 0 18 22" fill="currentColor" aria-hidden="true"><circle cx="6" cy="5" r="1.5" /><circle cx="12" cy="5" r="1.5" /><circle cx="6" cy="11" r="1.5" /><circle cx="12" cy="11" r="1.5" /><circle cx="6" cy="17" r="1.5" /><circle cx="12" cy="17" r="1.5" /></svg>
                        </button>
{/snippet}

{#snippet dayStopCard(stop: DayStop, index: number)}
                <article class="stop day-stop" data-stop-key={stop.key} class:dragging={dragKey === stop.key} class:drop-target={dragKey !== null && overKey === stop.key && dragKey !== stop.key}>
                    <div class="stop-heading">
                        {@render stopDragHandle(stop, index)}
                        <div class="stop-title"><h2>{stop.name}{#if stop.visitNumber}<small class="visit-number"> · visit {stop.visitNumber}</small>{/if}</h2>
                            {#if stop.location}
                                {#if stop.distanceKm !== null || stop.location.address}<p>{#if stop.distanceKm !== null}{distanceLabel(stop.distanceKm)} away{stop.location.address ? ' · ' : ''}{/if}{stop.location.address ?? ''}</p>{/if}{#if stop.location.coordinateAccuracy === 'shopping-centre'}<HelpText label="Help with shopping centre coordinates"><p>Directions use the shopping centre location.</p></HelpText>{:else if stop.location.coordinateAccuracy === 'suburb'}<HelpText label="Help with approximate suburb coordinates"><p>Approximate suburb location. Check the destination before travelling.</p></HelpText>{/if}
                            {:else}<p>Your chosen place</p>{/if}
                            {#if stop.returnVisit}<p class="return-visit">Already visited this trip. Nowhere else covers these errands. Tap Visited again if you still can’t finish them, and they move to Unavailable.</p>{/if}
                        </div>
                        <div class="stop-actions">
                            <a href={stop.location ? directions(stop.location) : placeDirections(stop.name)} target="_blank" rel="noopener noreferrer">{stop.location ? 'Directions' : 'Map'} ↗</a>
                            <button class="visited-btn" disabled={commitState.isHistorical} onclick={() => markVisited(stop)} title={stop.returnVisit ? 'Mark visited again: errands still open here move to Unavailable' : 'Mark this place visited: errands still open move to another place'}>{stop.returnVisit ? 'Visited again ✓' : 'Visited ✓'}</button>
                            {#if stop.added}<button class="visited-btn" disabled={commitState.isHistorical} onclick={() => removeStop(stop.key)} title="Remove this stop you added from the trip">Remove</button>{/if}
                        </div>
                    </div>
                    <p class="match-count">{groupErrands(stop.errands.map(errand => ({ errand })), groupInherited).length} errands · {stop.errands.length} tasks</p>
                    <ul class="errand-groups">{#each groupErrands(stop.errands.map(errand => ({ errand })), groupInherited) as group (group.id)}
                        {#snippet errandRows()}
                            {#each group.rows as row (row.errand.item.id)}
                                {@const hasTypedPlace = isLocationOptionalErrand(row.errand) && !!errandPlaces[row.errand.item.id]}
                                {@const editing = hasTypedPlace && !commitState.isHistorical && editingPlaceId === row.errand.item.id}
                                <li class="day-errand-row" class:editing-place={editing}>
                                    <div class="day-errand-header">
                                        <button class="errand" class:waiting-leg={row.errand.leg && !row.errand.leg.active} onclick={() => navigateToErrand(row.errand, stop.key)}><span>{row.errand.item.name}</span>{#if row.errand.leg && !row.errand.leg.active}<small>{legWaitLabel(row.errand)}</small>{/if}</button>
                                        {#if row.errand.leg?.active}
                                            {#if row.errand.leg.index > 0}<button class="change-place" disabled={commitState.isHistorical} onclick={() => undoLeg(row.errand)} title={`Mark leg ${row.errand.leg.index} not done`} aria-label={`Undo leg ${row.errand.leg.index} of ${row.errand.item.name}`}>Undo leg {row.errand.leg.index}</button>{/if}
                                            <button class="change-place leg-done" disabled={commitState.isHistorical} onclick={() => finishLeg(row.errand)} title={row.errand.leg.index + 1 >= row.errand.leg.count ? 'Last leg done: ticks the item' : 'Leg done: the next leg becomes active'} aria-label={`Leg ${row.errand.leg.index + 1} done: ${row.errand.item.name}`}>Done ✓</button>
                                        {/if}
                                        {#if hasTypedPlace}
                                            {#if editing}
                                                <button class="change-place" disabled={commitState.isHistorical} onclick={() => clearPlace(row.errand)} title="Clear place and move back to Choose a place" aria-label={`Clear place for ${row.errand.item.name}`}>Clear</button>
                                                <button class="change-place" onclick={() => editingPlaceId = null} title="Cancel changing place" aria-label={`Cancel changing place for ${row.errand.item.name}`}>Cancel</button>
                                            {:else}
                                                <button class="change-place" disabled={commitState.isHistorical} onclick={() => startChangePlace(row.errand)} title="Choose a different place" aria-label={`Change place for ${row.errand.item.name}`}>Change</button>
                                            {/if}
                                        {/if}
                                    </div>
                                    {#if editing}
                                        {@const rowTag = placeTag(row.errand)}
                                        <ErrandPlacePicker tag={rowTag} history={placeHistory[rowTag] ?? []} suggestions={sharedPlaceSuggestions} disabled={commitState.isHistorical}
                                            autoFocus={true} placeholder={`New place (currently ${stop.name})`}
                                            onChoose={(place) => choosePlace([row], place)} onForget={(place) => forgetPlace(rowTag, place)}
                                            onCancel={() => editingPlaceId = null} />
                                    {/if}
                                </li>
                            {/each}
                        {/snippet}
                        {@render errandGroup(group, errandRows)}
                    {/each}</ul>
                    {#if stop.location && !customIds.has(stop.location.id) && stop.location.source}<a class="source" href={stop.location.source} target="_blank" rel="noopener noreferrer">Location source ↗</a>{/if}
                </article>
{/snippet}
{#if reportRadius !== undefined}
    {#if reportContent}
        {@render reportContent(dayPlan, includesLoading, includeErrors)}
    {:else}
        <TripStopsReport plan={dayPlan} loading={includesLoading} errors={includeErrors} onBack={() => onBack?.()} />
    {/if}
{:else if showHotSuburbs && useBuiltInLocations}
    <HotSuburbsScreen initialIds={hotSuburbIds} onBack={() => showHotSuburbs = false} onSave={saveHotSuburbs} />
{:else}
<div class="nearby-screen">
    <nav class="top-index-bar" aria-label="Nearby errands navigation">
        <button class="back" onclick={onBack} aria-label="Back to lists" title="Back to lists">←</button>
        <h1 class="sr-only">Nearby errands</h1>
        <div class="section-index" bind:this={indexBarEl} role="group" aria-label="Page sections">
            {#each indexItems as item (item.id)}
                <button type="button" class="index-chip" data-index-id={item.id}
                    class:active={activeSection === item.id}
                    aria-current={activeSection === item.id ? 'true' : undefined}
                    aria-label={item.label} title={item.label}
                    onclick={() => item.id === 'nearby' ? jumpToTop() : jumpToSection(item.id)}>
                    {#if item.id === 'nearby'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14" /><path d="M12 20V9" /><path d="m6.5 14.5 5.5-5.5 5.5 5.5" /></svg>
                    {:else if item.id === 'filter'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z" /></svg>
                    {:else if item.id === 'choose-place'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><path d="M12 7.5v5M9.5 10h5" /></svg>
                    {:else if item.id === 'trip-stops'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4" /><path d="M5 4h11l-2 3.5 2 3.5H5" /><circle cx="17" cy="18" r="2" /><path d="M9 18h6" /></svg>
                    {:else if item.id === 'tasks'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 1.5 1.5L8 5" /><path d="m4 12 1.5 1.5L8 11" /><path d="m4 18 1.5 1.5L8 17" /><path d="M11 6h9M11 12h9M11 18h9" /></svg>
                    {:else if item.id === 'paused'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
                    {:else if item.id === 'alternatives'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5" /><path d="M4 20 21 3" /><path d="M21 16v5h-5" /><path d="m15 15 6 6" /><path d="m4 4 5 5" /></svg>
                    {:else if item.id === 'locations'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.4" /></svg>
                    {:else if item.id === 'location-free'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" /><circle cx="7" cy="7" r="1.5" /></svg>
                    {:else if item.id === 'hashtags'}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" /></svg>
                    {:else}
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
                    {/if}
                </button>
            {/each}
        </div>
    </nav>
    <main bind:this={mainEl} onscroll={updateActiveSection}>
        {#if commitState.isHistorical}<p class="notice">Viewing historical todos, custom locations and errand hashtags. Exit history to make changes.</p>{/if}
        <section class="page-section nearby-strip" bind:this={nearbySectionEl} class:section-highlight={highlightedTarget === 'nearby'} aria-labelledby="nearby-strip-heading">
            <div class="nearby-header">
                <button class="recently-modified-toggle" class:active={recentlyModifiedFirst}
                    aria-label="Recently modified first" aria-pressed={recentlyModifiedFirst}
                    title={`Recently modified first: ${recentlyModifiedFirst ? 'on' : 'off'}. When on, source lists are sorted by their most recently modified nearby task. Pills from the same list stay together in source order, including task names inside grouped pills. When off, the usual order is used.`}
                    onclick={toggleRecentlyModifiedFirst} disabled={commitState.isHistorical}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                    </svg>
                </button>
                <h2 id="nearby-strip-heading"><button class="nearby-heading" title="Go to distance setting" onclick={() => jumpToSection('filter')}>Nearby</button></h2>
                {#if inclusionSources.length}<button type="button" class="include-refresh" aria-label="Refresh included errands" aria-busy={includesLoading} title="Refresh calendar and bills inclusions" disabled={includesLoading} onclick={refreshIncludes}><span aria-hidden="true">↻</span></button>{/if}
                <select class="preview-limit" aria-label="Items per pill" title="Items per pill" value={previewLimit} onchange={setPreviewLimit} disabled={commitState.isHistorical}>{#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as count}<option value={count}>{count}</option>{/each}</select>
                <label class="nearby-grouping-toggle" title="Show hashtag grouping">
                    <input type="checkbox" bind:checked={showHashtagGrouping} aria-label="Show hashtag grouping" />
                    <span>#</span>
                </label>
            </div>
            {#if showHashtagGrouping}
                <div class="nearby-tag-groups" role="group" aria-label="Group nearby errands by hashtag">
                    <button type="button" class="nearby-tag-group" class:active={activeNearbyTag === null} aria-pressed={activeNearbyTag === null} onclick={() => selectedNearbyTag = null}>All</button>
                    {#each nearbyTags as tag (tag)}
                        <button type="button" class="nearby-tag-group" class:active={activeNearbyTag === tag} aria-pressed={activeNearbyTag === tag} onclick={() => selectedNearbyTag = tag}>#{tag}</button>
                    {/each}
                </div>
            {/if}
            {#if visibleNearbyPills.length}
                <div class="nearby-pills">
                    {#each visibleNearbyPills as pill (pill.id)}
                        {@const segments = nearbyPillSegments(pill.name, pill.tags)}
                        <span class="nearby-pill">
                            {#if pill.id.startsWith('list:') && pill.errands.length > 1}{@render groupCheckbox(pill.list)}{/if}
                            <button class="nearby-pill-link" title={`${pill.list.name}: ${segments.map(segment => segment.text).join('')}`}
                                onclick={() => navigateToPill(pill)}>
                                <span class="nearby-pill-name">{#each segments as segment}{#if segment.matched}<span class="nearby-pill-tag">{segment.text}</span>{:else}{segment.text}{/if}{/each}</span>
                            </button>
                        </span>
                    {/each}
                </div>
            {/if}
            {#if includesLoading}<p class="include-loading-status" role="status">Refreshing included errands…</p>{/if}
            {#each includeErrors as error}<p role="alert" class="error">{error}</p>{/each}
        </section>
        <section class="page-section position" bind:this={filterSectionEl} class:section-highlight={highlightedTarget === 'filter'} aria-labelledby="filter-section-heading">
            <h2 id="filter-section-heading">Filter</h2>
            <div class="location-shortcuts">
                <button class="suburb-shortcut no-filter-shortcut" class:active={!effectiveFilterEnabled}
                    aria-pressed={!effectiveFilterEnabled} disabled={commitState.isHistorical}
                    title="Show all matching errands without a location filter" onclick={selectNoFilter}>No filter</button>
                <button class="primary location-icon" onclick={useGps} disabled={locating || commitState.isHistorical}
                    aria-label={locating ? 'Finding your location…' : origin ? 'Update my location' : 'Use my location'}
                    title={locating ? 'Finding your location…' : origin ? 'Update my location' : 'Use my location'} aria-busy={locating}>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3" /></svg>
                </button>
                {#each hotSuburbs as suburb (suburb.id)}
                    <button class="suburb-shortcut" class:active={effectiveFilterEnabled && effectiveSavedLocation?.source === 'suburb' && effectiveSavedLocation.label === suburb.name}
                        aria-pressed={effectiveFilterEnabled && effectiveSavedLocation?.source === 'suburb' && effectiveSavedLocation.label === suburb.name}
                        disabled={commitState.isHistorical} title={`Start near ${suburb.name} centre`} onclick={() => selectSuburb(suburb)}>{suburb.name}</button>
                {/each}
                {#each customStartingPoints as location (location.id)}
                    <button class="suburb-shortcut custom-starting-point" class:active={effectiveFilterEnabled && effectiveSavedLocation?.source === 'custom' && effectiveSavedLocation.customLocationId === location.id}
                        aria-pressed={effectiveFilterEnabled && effectiveSavedLocation?.source === 'custom' && effectiveSavedLocation.customLocationId === location.id}
                        disabled={commitState.isHistorical} title={`Start near ${location.name}`} onclick={() => selectCustomLocation(location.id)}>{location.name}</button>
                {/each}
                {#if useBuiltInLocations}
                    <button class="location-icon" disabled={commitState.isHistorical} onclick={() => showHotSuburbs = true} aria-label="Edit hot suburbs" title="Edit hot suburbs">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m16 3 5 5-12 12-6 1 1-6zM13 6l5 5" /></svg>
                    </button>
                {/if}
            </div>
            <div class="location-details-controls">
                <HelpText label="Help with starting location"><p class="hint">{useBuiltInLocations
                    ? 'Choose No filter to show matching errands at any distance, without a starting location. Choose GPS or a starting-point pill to filter by distance again. Under Locations, add or edit a place anywhere in the world and turn on Available as a starting point to show its pill beside the suburbs. Its hashtags still work as an errand destination. Your starting location and filter choice sync across your devices.'
                    : 'Choose No filter to show matching errands at any distance, without a starting location. Choose GPS or a starting-point pill to filter by distance again. Under Locations, add or edit a place anywhere in the world and turn on Available as a starting point to show its pill here. Its hashtags still work as an errand destination. Your starting location and filter choice sync across your devices.'}</p></HelpText>
                {#if effectiveFilterEnabled && effectiveSavedLocation}
                    <button class="location-details-toggle" onclick={() => showLocationDetails = !showLocationDetails}
                        aria-label={showLocationDetails ? 'Hide location details' : 'Show location details'}
                        title={showLocationDetails ? 'Hide location details' : 'Show location details'}
                        aria-expanded={showLocationDetails} aria-controls="starting-location-details">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d={showLocationDetails ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} /></svg>
                    </button>
                {/if}
            </div>
            {#if locationError}<p role="alert" class="error">{locationError}</p>{/if}
            <div id="starting-location-details" hidden={!effectiveFilterEnabled || !showLocationDetails}>
                {#if origin}<p class="origin">{originLabel}{accuracy !== null ? ` · GPS accuracy approximately ${Math.round(accuracy)} m` : ''}</p>{/if}
                {#if effectiveFilterEnabled && effectiveSavedLocation}<p class="hint">Last updated: {new Date(effectiveSavedLocation.updatedAt).toLocaleString()}</p>{/if}
            </div>
            <div class="filters">{#if effectiveFilterEnabled}<label>Within <select bind:value={radius}>{#each TRIP_STOP_RADII as km}<option value={km}>{km} km</option>{/each}</select></label>{:else}<p class="hint">No filter · Matching errands at any distance</p>{/if}</div>
        </section>

        <section class="page-section suggestions" aria-labelledby="suggested-stops-heading" bind:this={todaysStopsEl} class:section-highlight={highlightedTarget === 'trip-stops'}>
            <div class="day-heading"><h2 id="suggested-stops-heading">Trip stops</h2>
                <div class="day-heading-actions">
                    <a class="trip-report-link" href={appUrl(`/trip-stops-report?radius=${radius}`)} target="_blank" rel="noopener noreferrer">Open report</a>
                    <button class="rearrange-toggle" class:active={rearrangeView} aria-pressed={rearrangeView} onclick={() => { rearrangeView = !rearrangeView; if (rearrangeView) editingPlaceId = null; }}
                        title={rearrangeView ? 'Show full stop details' : 'Rearrange view: one line per stop, and add locations'}>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4 5 7l3 3" /><path d="M5 7h14" /><path d="m16 14 3 3-3 3" /><path d="M19 17H5" /></svg>
                        <span>Rearrange</span>
                    </button>
                </div>
            </div>
            {#if needsOrigin}
                <p class="empty">Choose No filter to see matching errands at any distance, or use your location or a starting-point pill to see nearby errands. Places you add and places you type for location-free errands still appear below.</p>
            {/if}
            <p class="coverage" aria-live="polite">{coveredCount} of {errandGroupsAll.length} errand{errandGroupsAll.length === 1 ? '' : 's'} covered by {dayPlan.stops.length} stop{dayPlan.stops.length === 1 ? '' : 's'} {needsOrigin ? 'until you choose a starting point' : effectiveFilterEnabled ? `within ${radius} km` : 'without a distance limit'}.</p>
            <div class="location-details-controls">
                <HelpText label="Help with trip stops"><p class="hint">A short set of places covering your errands, so you go to each place only once. Drag a stop’s handle to put stops in the order you’ll visit them. Tap Visited when you leave a place: errands you didn’t finish there move to another matching place, and the place is only suggested again for them if nowhere else covers them (shown in orange). Tap Visited again on an orange stop if you still couldn’t finish, and those errands move to Unavailable. New errands can still go to a place you visited. For #errand, #bank and other location-free errands, type where you’ll do them; places you used before for the same hashtag are suggested. The trip has no time limit: tap New trip when you want a fresh start. The plan updates live and syncs across your devices.</p><p class="hint">Move errands: write <code>#a -&gt; #b</code> (spaces around the arrow) to do the errand at A, then B. Use more arrows for more places. Tags between two arrows mean any of those places. Each place shows its leg, such as (1/2); later legs are greyed until you tap Done ✓ on the one before, and each place stays grouped under a single stop. Done ✓ on the last leg ticks the item.</p></HelpText>
                {#if rearrangeView && dayPlan.stops.length}
                    <button type="button" class="location-details-toggle" class:active={allStopPillsExpanded}
                        aria-pressed={allStopPillsExpanded}
                        aria-label={allStopPillsExpanded ? 'Collapse all stop pills to 2 rows' : 'Expand all stop pills to show full text'}
                        title={allStopPillsExpanded ? 'Collapse all to 2 rows' : 'Expand all to show full text'}
                        onclick={toggleAllStopPillsExpanded}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            {#if allStopPillsExpanded}
                                <path d="m7 20 5-5 5 5" /><path d="m7 4 5 5 5-5" />
                            {:else}
                                <path d="m7 15 5 5 5-5" /><path d="m7 9 5-5 5 5" />
                            {/if}
                        </svg>
                    </button>
                {/if}
            </div>
            {#if errands.length === 0}<p class="empty">{pausedErrands.length ? 'Your remaining errands are paused.' : 'Add location hashtags to an unchecked todo, note or list name to find places to go.'}</p>{/if}
            {#if needsPlaceGroups.length}
                <div class="needs-place" bind:this={choosePlaceEl} class:section-highlight={highlightedTarget === 'choose-place'}>
                    <h3>Choose a place ({needsPlaceGroups.length})</h3>
                    <ul class="errand-groups">{#each needsPlaceGroups as group (group.id)}
                        {@const tag = placeTag(group.rows[0].errand)}
                        {#if group.rows.length > 1}
                            <li class="needs-place-row needs-place-group">
                                <button class="errand" onclick={() => navigateToList(group.list.id)}><span>{group.list.name}</span><small>{group.rows.length} tasks · #{tag} · choose each place below, or all at once here</small></button>
                                <ErrandPlacePicker {tag} history={placeHistory[tag] ?? []} suggestions={sharedPlaceSuggestions} disabled={commitState.isHistorical} placeholder="All at…"
                                    onChoose={(place) => choosePlace(group.rows, place)} onForget={(place) => forgetPlace(tag, place)} />
                                <ul class="needs-place-items">{#each group.rows as row (row.errand.item.id)}
                                    {@const rowTag = placeTag(row.errand)}
                                    <li class="needs-place-row">
                                        <button class="errand" onclick={() => navigateToErrand(row.errand)}><span>{row.errand.item.name}</span></button>
                                        <ErrandPlacePicker tag={rowTag} history={placeHistory[rowTag] ?? []} suggestions={sharedPlaceSuggestions} disabled={commitState.isHistorical}
                                            onChoose={(place) => choosePlace([row], place)} onForget={(place) => forgetPlace(rowTag, place)} />
                                    </li>
                                {/each}</ul>
                            </li>
                        {:else}
                            <li class="needs-place-row">
                                <button class="errand" onclick={() => navigateToErrand(group.rows[0].errand)}><span>{group.rows[0].errand.item.name}</span><small>{errandLocation(group.rows[0].errand)} · #{tag}</small></button>
                                <ErrandPlacePicker {tag} history={placeHistory[tag] ?? []} suggestions={sharedPlaceSuggestions} disabled={commitState.isHistorical}
                                    onChoose={(place) => choosePlace(group.rows, place)} onForget={(place) => forgetPlace(tag, place)} />
                            </li>
                        {/if}
                    {/each}</ul>
                </div>
            {/if}
            {#if rearrangeView}
                <ul class="stop-pills" bind:this={dayStopList}>
                    {#each dayPlan.stops as stop, index (stop.key)}
                        {@const pillExpanded = expandedStopKeys[stop.key] === true}
                        {@const pillErrands = pillExpanded
                            ? stop.errands.map(errand => ({ name: errand.item.name.replace(/\s+/g, ' ').trim() || errand.item.name, errand }))
                            : stopPillErrands(stop.errands)}
                        {@const errandCount = groupErrands(stop.errands.map(errand => ({ errand })), groupInherited).length}
                        <li class="stop-pill" data-stop-key={stop.key} class:expanded={pillExpanded} class:dragging={dragKey === stop.key} class:drop-target={dragKey !== null && overKey === stop.key && dragKey !== stop.key} class:return-pill={stop.returnVisit}>
                            {@render stopDragHandle(stop, index)}
                            <StopPillText name={stop.name} count={errandCount} errands={pillErrands} expanded={pillExpanded} onOpenErrand={(errand) => navigateToErrand(errand, stop.key)} />
                            {#if stop.added}<button class="remove-stop" disabled={commitState.isHistorical} onclick={() => removeStop(stop.key)} aria-label={`Remove ${stop.name} from the trip`} title="Remove from the trip">×</button>{/if}
                            <button type="button" class="stop-pill-expand" class:expanded={pillExpanded}
                                aria-expanded={pillExpanded}
                                aria-label={pillExpanded ? `Collapse ${stop.name} to 2 rows` : `Expand ${stop.name} to show full text`}
                                title={pillExpanded ? 'Show 2 rows' : 'Show full text'}
                                onclick={() => toggleStopPillExpanded(stop.key)}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={pillExpanded ? 'm18 15-6-6-6 6' : 'm6 9 6 6 6-6'} /></svg>
                            </button>
                        </li>
                    {:else}<li class="hint">No stops yet. Add a location below.</li>{/each}
                </ul>
                <AddStopPicker {locations} {origin} existingKeys={dayStopKeys} existingNames={dayStopNames} disabled={commitState.isHistorical} onAdd={addStop} />
            {:else}
                <div bind:this={dayStopList}>
                    {#each dayPlan.stops as stop, index (stop.key)}{@render dayStopCard(stop, index)}{/each}
                </div>
            {/if}
            {#if dayPlan.unavailable.length && !needsOrigin}
                <div class="unavailable">
                    <h3>{effectiveFilterEnabled ? 'Items without a nearby match' : 'Items without a matching location'} ({groupErrands(dayPlan.unavailable.map(errand => ({ errand })), groupInherited).length})</h3>
                    <ul class="errand-groups">{#each groupErrands(dayPlan.unavailable.map(errand => ({ errand })), groupInherited) as group (group.id)}
                        {#snippet errandRows()}
                            {#each group.rows as { errand } (errand.item.id)}<li>
                                <button class="errand" onclick={() => navigateToErrand(errand)}><span>{errand.item.name}</span><small>{errand.list.name}{errand.inclusion ? ' · ' + (errand.inclusion.type === 'calendar' ? 'Calendar' : 'Bills') : errand.item.note ? ' · Note' : ''}</small><small>{effectiveFilterEnabled && supportedIds.has(sourceItemId(errand)) ? `No match within ${radius} km. Try a larger radius.` : 'No matching location in the database. Add a place in Locations.'}</small></button>
                            </li>{/each}
                        {/snippet}
                        {@render errandGroup(group, errandRows)}
                    {/each}</ul>
                </div>
            {/if}
            {#if tripVisits.length || (nearbyDay.added ?? []).length || nearbyDay.order.length}
                <div class="visited-today">
                    <div class="visited-heading"><h3>Visited this trip ({tripVisits.length})</h3>
                        <button class="new-trip" disabled={commitState.isHistorical} onclick={newTrip} title="Clear visited places, added stops and stop order">New trip</button></div>
                    <ul>{#each tripVisits as { key, visit, notDone } (key)}
                        <li class="visited-row"><span>✓ {visit.name}<small class="visited-detail">{notDone ? `${notDone} errand${notDone === 1 ? '' : 's'} not done here` : 'Nothing left from this visit'}</small></span><small>{visitAge(visit.visitedAt)}</small>
                            <button disabled={commitState.isHistorical} onclick={() => undoVisit(key)} aria-label={`Mark ${visit.name} not visited`} title="Suggest this place again for every errand">Undo</button></li>
                    {:else}<li class="hint">No places visited yet.</li>{/each}</ul>
                </div>
            {/if}
        </section>

        <section class="page-section task-checklist" bind:this={tasksSectionEl} class:section-highlight={highlightedTarget === 'tasks'} aria-labelledby="matched-tasks-heading">
            <div class="checklist-heading"><h2 id="matched-tasks-heading">Matched tasks ({checklistGroups.length})</h2>{#if completedChecklist.length}<button disabled={commitState.isHistorical} onclick={clearCompletedTasks}>Clear completed</button>{/if}</div>
            <HelpText label="Help with matched tasks"><p class="hint">Ticks update the original todos. Completed tasks stay until cleared. Dismissed notes and unchecked tasks return when edited; checked todos stay completed. Expand a grouped errand to manage its individual tasks. Tasks using inherited hashtags share an errand; tasks with their own errand hashtags stay separate. The group checkbox completes only its parent list and hides inherited tasks; individual task checkboxes stay unchanged. Tasks with their own errand hashtags remain visible. The count is the number of errands. This checklist syncs across devices. Manage tags for tasks with no set location under Location-free errand hashtags below.</p></HelpText>
            <ul class="errand-groups">{#each checklistGroups as group (group.id)}
                {#snippet errandRows()}
                    {#each group.rows as row (row.errand.item.id)}
                        <li class="checklist-row" class:completed={row.done}>
                            {#if row.errand.inclusion}<span class="note-mark" aria-label={`${row.errand.inclusion.type === 'calendar' ? 'Calendar' : 'Bills'} inclusion`} title="Manage this entry in Simple Todo">↗</span>{:else if row.errand.item.note}<span class="note-mark" aria-label="Note">📝</span>{:else}<input type="checkbox" checked={row.done} disabled={commitState.isHistorical} aria-label={`Completed: ${row.errand.item.name}`} onchange={(event) => setTaskDone(row.errand.item.id, event.currentTarget.checked)} />{/if}
                            <button class="errand" onclick={() => navigateToErrand(row.errand)}><span>{row.errand.item.name}</span><small>{errandLocation(row.errand)}{row.errand.inclusion ? ' · ' + (row.errand.inclusion.type === 'calendar' ? 'Calendar' : 'Bills') : row.errand.item.note ? ' · Note' : ''}</small>{#if !row.done && isLocationOptionalErrand(row.errand) && !locationIds.has(row.errand.item.id)}<small>{errandPlaces[row.errand.item.id] ? `At ${errandPlaces[row.errand.item.id]}` : `${locationOptionalTag(row.errand) === 'bank' ? 'Choose a bank or ATM' : 'Choose a place'} under Trip stops.`}</small>{:else if !row.done && (origin || !effectiveFilterEnabled) && !nearbyIds.has(row.errand.item.id)}<small>{effectiveFilterEnabled && supportedIds.has(row.errand.item.id) ? `No match within ${radius} km.` : 'No matching location in the database.'}</small>{/if}</button>
                            {#if !row.done}<button class="pause-task" disabled={commitState.isHistorical} onclick={() => pauseItem(row.errand.item.id, true)} aria-label={`Pause ${row.errand.item.name}`} title="Pause this errand"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg></button>{/if}
                            <button class="dismiss-task" disabled={commitState.isHistorical} onclick={() => dismissTask(row.errand.item.id)} aria-label={`Dismiss from errands: ${row.errand.item.name}`} title="Dismiss from errands">×</button>
                        </li>
                    {/each}
                {/snippet}
                {@render errandGroup(group, errandRows)}
            {:else}<li class="hint">{pausedErrands.length ? 'Your remaining errands are paused. Expand Paused errands to resume them.' : 'No matched tasks. Add location hashtags to a todo, note or list name.'}</li>{/each}</ul>
        </section>

        {#if pausedTags.length || pausedErrands.length}
            <details class="page-section paused-errands" bind:this={pausedSectionEl} bind:open={showPaused} class:section-highlight={highlightedTarget === 'paused'}>
                <summary>Paused errands ({pausedGroups.length})</summary>
                <HelpText label="Help with paused errands"><p class="hint">Resume individual errands below. Hashtag pauses apply to all tasks using that tag. Original tasks stay unchanged, and pauses sync across devices.</p></HelpText>
                <div class="pause-actions">{#each pausedTags as tag (tag)}<button disabled={commitState.isHistorical} onclick={() => pauseTag(tag, false)}>Resume all #{tag} errands</button>{/each}</div>
                <ul class="errand-groups">{#each pausedGroups as group (group.id)}
                    {#snippet errandRows()}
                        {#each group.rows as row (row.errand.item.id)}<li class="checklist-row"><button class="errand" onclick={() => navigateToErrand(row.errand)}><span>{row.errand.item.name}</span><small>{errandLocation(row.errand)}</small>{#if isErrandPaused(row.errand, pausedTags)}<small>Paused by hashtag: {row.errand.tags.map(normalizeLocationTag).filter(tag => pausedTags.includes(tag)).map(tag => '#' + tag).join(', ')}</small>{/if}</button>{#if row.itemPaused}<button class="resume-task" disabled={commitState.isHistorical} onclick={() => pauseItem(row.errand.item.id, false)} aria-label={`Resume ${row.errand.item.name}`} title="Resume this errand"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l14-8z" /></svg></button>{/if}</li>{/each}
                    {/snippet}
                    {@render errandGroup(group, errandRows)}
                {:else}<li class="hint">No unfinished paused tasks.</li>{/each}</ul>
            </details>
        {/if}

        {#if dayPlan.alternatives.length}
            <details class="page-section alternatives" bind:this={alternativesSectionEl} bind:open={showAlternatives} class:section-highlight={highlightedTarget === 'alternatives'}>
                <summary>Alternatives ({dayPlan.alternatives.length} other locations)</summary>
                <HelpText label="Help with alternative stops"><p class="hint">Other shops matching your items, nearest first when using a starting point, or alphabetically with No filter. These offer alternatives to your trip stops.</p></HelpText>
                {#if showAlternatives}{#each dayPlan.alternatives as stop (stop.location.id)}{@render stopCard(stop)}{/each}{/if}
            </details>
        {/if}

        <details class="page-section custom" bind:this={locationsSectionEl} bind:open={showLocations} class:section-highlight={highlightedTarget === 'locations'}>
            <summary>Locations ({customLocations.length})</summary>
            <div class="locations-mode-switch" role="group" aria-label="Locations view">
                <button type="button" class="mode-btn" class:active={locationsMode === 'form'} aria-pressed={locationsMode === 'form'} onclick={() => setLocationsMode('form')}>Form</button>
                <button type="button" class="mode-btn" class:active={locationsMode === 'text'} aria-pressed={locationsMode === 'text'} onclick={() => setLocationsMode('text')}>Text</button>
            </div>
            {#if locationsMode === 'text'}
                <div class="locations-text-pane">
                    <div class="locations-text-header">
                        <h3>Locations text</h3>
                        <div class="locations-text-actions">
                            <button type="button" class="primary reload-locations-btn" disabled={commitState.isHistorical}
                                onclick={reloadLocationsFromText} aria-label="Reload locations from text"
                                title="Reload locations from text (adds new and updates matching names)">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
                            </button>
                            <button type="button" onclick={copyLocationsText} aria-label="Copy locations text" title="Copy locations text">{locationsCopied ? 'Copied' : 'Copy'}</button>
                            <button type="button" onclick={resetLocationsText} aria-label="Reset text to saved locations" title="Reset text to current saved locations">Reset</button>
                        </div>
                    </div>
                    <HelpText label="Help with locations text format"><p class="hint">Separate locations with a blank line. Each block needs Name:, Tags: and Coords: (latitude, longitude), with optional Address: and Starting point: yes. Reloading adds new locations and updates matching names without deleting others.</p></HelpText>
                    <textarea class="locations-textarea" bind:value={locationsText} disabled={commitState.isHistorical}
                        rows={Math.max(8, Math.min(24, locationsText.split('\n').length + 2))} spellcheck="false"
                        aria-label="Custom locations text"
                        placeholder={"Name: My local pharmacy\nTags: #pharmacy\nCoords: -37.8136, 144.9631\nAddress: 123 High St\nStarting point: yes"}></textarea>
                    {#if locationsTextError}<p class="error" role="alert">{locationsTextError}</p>{/if}
                    {#if locationsTextStatus}<p class="status-ok" role="status">{locationsTextStatus}</p>{/if}
                </div>
            {:else}
                <div class="location-form" bind:this={locationFormEl} class:section-highlight={highlightedTarget === 'location-form'}>
                    <h3>{editingId ? 'Edit location' : 'Add a location'}</h3>
                    <HelpText label="Help with custom location hashtags"><p class="hint">{useBuiltInLocations
                        ? 'Add any shop or place with latitude, longitude and matching hashtags such as #postoffice, #pharmacy or #home. Turn on Available as a starting point to add its pill beside the suburbs. A #coles or #woolworths location also matches #supermarket automatically.'
                        : 'Add any shop or place with latitude, longitude and matching hashtags such as #postoffice, #pharmacy or #home. Turn on Available as a starting point to show its pill at the top. A #coles or #woolworths location also matches #supermarket automatically.'}</p></HelpText>
                    <form onsubmit={(event) => { event.preventDefault(); saveLocation(); }}>
                        <fieldset disabled={commitState.isHistorical}>
                            <label>Name<input bind:this={locationNameInput} bind:value={name} required placeholder="My local pharmacy" /></label>
                            <label>Address (optional)<input bind:value={address} placeholder="Street and suburb" /></label>
                            <label>Matching hashtags<input bind:value={tags} required placeholder="#pharmacy" /></label>
                            <div class="coordinates"><label>Latitude<input bind:value={latitude} inputmode="decimal" required placeholder="−37.8136" /></label><label>Longitude<input bind:value={longitude} inputmode="decimal" required placeholder="144.9631" /></label></div>
                            <label class="starting-point-toggle"><input type="checkbox" role="switch" bind:checked={startingPoint} />Available as a starting point</label>
                            <button type="button" disabled={!origin} onclick={() => { if (origin) { latitude = String(origin.latitude); longitude = String(origin.longitude); } }}>Use starting location coordinates</button>
                            <div class="form-actions"><button class="primary" type="submit">{editingId ? 'Save changes' : 'Add location'}</button>{#if editingId}<button type="button" onclick={clearForm}>Cancel edit</button>{/if}</div>
                        </fieldset>
                        {#if formError}<p class="error" role="alert">{formError}</p>{/if}
                    </form>
                </div>
                <h3>Your locations ({customLocations.length})</h3>
                <HelpText label="Help with saving locations"><p class="hint">Saved locations sync across your devices and are included in JSON backups.</p></HelpText>
                {#each customLocations as location (location.id)}
                    <article class="saved"><div><strong>{location.name}</strong><p>{location.tags.map(tag => '#' + tag).join(' ')} · {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</p></div><div class="form-actions">
                        <button disabled={commitState.isHistorical} onclick={() => editLocation(location)}>Edit</button><button disabled={commitState.isHistorical} onclick={() => deleteTarget = location}>Delete</button>
                    </div></article>
                {:else}<p class="hint">No custom locations yet.</p>{/each}
            {/if}
        </details>

        <details class="page-section location-free-tags" bind:this={locationFreeSectionEl} bind:open={showLocationFree} class:section-highlight={highlightedTarget === 'location-free'}>
            <summary>Location-free errand hashtags ({locationOptionalTags.length})</summary>
            <p class="hint">Tasks and lists with these hashtags appear in Nearby and Matched tasks without a saved destination or starting point. Add your own, such as #shopping. This list syncs across your devices and is included in backups.</p>
            <form onsubmit={(event) => { event.preventDefault(); addOptionalTag(); }}>
                <fieldset disabled={commitState.isHistorical}>
                    <label>New location-free hashtag<input bind:value={newOptionalTag} required placeholder="#shopping" aria-describedby="optional-tag-format" /></label>
                    <p class="hint" id="optional-tag-format">Use one hashtag with letters, numbers or underscores.</p>
                    <button class="primary" type="submit">Add hashtag</button>
                </fieldset>
                {#if optionalTagError}<p class="error" role="alert">{optionalTagError}</p>{/if}
            </form>
            <ul class="optional-tag-list">
                {#each locationOptionalTags as tag (tag)}
                    <li><strong>#{tag}</strong><button disabled={commitState.isHistorical} onclick={() => removeOptionalTag(tag)} aria-label={`Remove #${tag} from location-free errands`}>Remove</button></li>
                {:else}<li class="hint">No location-free hashtags. Add one above to include errands without a saved destination.</li>{/each}
            </ul>
            <p class="hint">Removing a hashtag stops it including tasks without a matching location. Existing tasks keep their hashtags.</p>
        </details>

        <details class="page-section available-tags" bind:this={availableTagsSectionEl} bind:open={showAvailableTags} class:section-highlight={highlightedTarget === 'hashtags'}>
            <summary>Available location hashtags</summary>
            <HelpText label="Help with location hashtags"><p class="hint">{useBuiltInLocations
                ? 'Add these hashtags to a list name to match its todos, or tag individual todos and notes. Notes and subnotes only match when tagged directly; they do not inherit list hashtags. Item errand hashtags take precedence over list hashtags. Unrelated hashtags such as #urgent on todos still inherit the list’s errand hashtags. Your location-free errand hashtags also appear here. Counts cover all locations in the database, including your saved places. #supermarket matches Coles, Woolworths and Aldi.'
                : 'Add these hashtags to a list name to match its todos, or tag individual todos and notes. Notes and subnotes only match when tagged directly; they do not inherit list hashtags. Item errand hashtags take precedence over list hashtags. Unrelated hashtags such as #urgent on todos still inherit the list’s errand hashtags. Your location-free errand hashtags also appear here. Counts cover your saved locations. #supermarket matches saved Coles, Woolworths and Aldi places.'}</p></HelpText>
            {#if useBuiltInLocations}
                <HelpText label="Help with suburb hashtags"><p class="hint">Melbourne suburbs are also available: #brunswick, #richmond or #brunswickeast. Suburb hashtags point to approximate suburb centres; remove spaces from multi-word names.</p></HelpText>
            {/if}
            <label class="tag-search">Find a location hashtag<input type="search" bind:value={tagQuery} placeholder={useBuiltInLocations ? 'e.g. bunnings, brunswick or st kilda' : 'Filter your hashtags'} /></label>
            {#if activeSelectedTag}
                <section class="tag-locations" bind:this={tagLocationsPanel} class:section-highlight={highlightedTarget === 'tag-locations'} aria-label={`Locations matching #${activeSelectedTag}`}>
                    <div class="checklist-heading"><h2>#{activeSelectedTag} · {selectedTagLocations.length} locations</h2><button aria-label="Close location list" onclick={() => selectedTag = null}>×</button></div>
                    <button disabled={commitState.isHistorical} onclick={() => { if (activeSelectedTag) pauseTag(activeSelectedTag, !pausedTags.includes(activeSelectedTag)); }}>{pausedTags.includes(activeSelectedTag) ? 'Resume all' : 'Pause all'} #{activeSelectedTag} errands</button>
                    <ul class="tag-location-list">
                        {#each selectedTagLocations as location (location.id)}
                            <li><div><strong>{location.name}</strong>{#if location.address}<p>{location.address}</p>{/if}</div><a href={directions(location)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${location.name}`}>Directions ↗</a></li>
                        {:else}<li class="hint">{locationOptionalTags.includes(activeSelectedTag) ? 'Choose the destination yourself. These tasks appear nearby without saved locations.' : 'No locations for this hashtag.'}</li>{/each}
                    </ul>
                </section>
            {/if}
            <ul class="tag-list">
                {#each visibleTags as entry (entry.tag)}
                    <li><button class:chosen={activeSelectedTag === entry.tag} aria-pressed={activeSelectedTag === entry.tag} onclick={() => selectTag(entry.tag)}><strong>#{entry.tag}</strong><span>{#if locationOptionalTags.includes(entry.tag)}No location needed{:else}{entry.count} location{entry.count === 1 ? '' : 's'}{/if}</span></button></li>
                {:else}<li>{availableTags.length ? 'No matching hashtags.' : 'No location hashtags yet. Add a place in Locations.'}</li>{/each}
            </ul>
            {#if !tagQuery.trim() && availableTags.length > 12}<button onclick={() => showAllTags = !showAllTags}>{showAllTags ? 'Show fewer hashtags' : `Show all ${availableTags.length} hashtags`}</button>{/if}
            <HelpText label="Help with tagging tasks and lists"><p class="hint">For example: name a list “Shopping #supermarket”, or tag one item “Buy milk #coles”. New location hashtags appear here automatically.</p></HelpText>
        </details>

        <details class="page-section nearby-settings" bind:this={settingsSectionEl} bind:open={showSettings} class:section-highlight={highlightedTarget === 'settings'}>
            <summary>Settings</summary>
            <label class="starting-point-toggle nearby-setting-toggle">
                <input type="checkbox" role="switch" checked={dontGroupTasks} disabled={commitState.isHistorical} onchange={toggleDontGroupTasks} />
                <span>Don’t group tasks with inherited hashtags</span>
            </label>
            <p class="hint">On by default. Each task inheriting a hashtag from its parent list appears separately in Nearby, Trip stops, Matched tasks and Trip Stops reports instead of being combined into a single list group. Turn off to group inherited tasks under their parent list. Syncs across devices and is included in backups.</p>
        </details>
        {#if useBuiltInLocations}
            <footer>{catalogue.locations.length} pre-recorded Melbourne locations · <a href={catalogue.source} target="_blank" rel="noopener noreferrer">{catalogue.attribution}</a> · <a href={catalogue.licenseUrl} target="_blank" rel="noopener noreferrer">{catalogue.license}</a><p>Catalogue retrieved: {catalogue.retrievedAt}. Store openings and closures may need manual updates.</p><p>{suburbLocations.length} suburb centres · <a href={suburbCatalogue.source} target="_blank" rel="noopener noreferrer">{suburbCatalogue.attribution}</a> · <a href={suburbCatalogue.licenseUrl} target="_blank" rel="noopener noreferrer">{suburbCatalogue.license}</a></p></footer>
        {/if}
    </main>
</div>
{#if deleteTarget}<ConfirmDialog message={`Delete “${deleteTarget.name}”?`} confirmLabel="Delete" isDanger={true} onConfirm={removeLocation} onCancel={() => deleteTarget = null} />{/if}

{/if}

<style>
    .nearby-screen { position: fixed; inset: 0; display: flex; flex-direction: column; background: var(--bg); color: var(--text); }
    .top-index-bar { display: flex; align-items: center; gap: .35rem; padding: .4rem .6rem; border-bottom: 1px solid var(--border); background: var(--bg); flex-shrink: 0; }
    .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .section-index { display: flex; align-items: center; gap: .35rem; flex: 1; min-width: 0; overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch; }
    .section-index::-webkit-scrollbar { display: none; }
    .index-chip { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 40px; height: 40px; padding: 0; border-radius: 999px; background: var(--bg2); color: var(--text); border: 1px solid var(--border); }
    .index-chip.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .index-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .page-section { border: 1px solid var(--border); border-radius: 8px; padding: .85rem; margin-bottom: .9rem; }
    details.page-section { padding: 0 .85rem; }
    details.page-section[open] { padding-bottom: .85rem; }
    .page-section h2 { font-size: 1rem; margin: 0 0 .5rem; }
    .page-section h3 { font-size: .95rem; margin: .8rem 0 .4rem; }
    .location-form { border-radius: 6px; padding-top: .1rem; }
    .location-form > h3 { margin-top: .2rem; }
    .locations-mode-switch { display: flex; gap: .4rem; margin: .2rem 0 .7rem; }
    .mode-btn { flex: 1; min-height: 40px; padding: .45rem .75rem; font-weight: 600; }
    .mode-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .locations-text-header { display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap; }
    .locations-text-header h3 { margin: 0; }
    .locations-text-actions { display: flex; align-items: center; gap: .4rem; }
    .reload-locations-btn { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; padding: 0; }
    .locations-textarea { width: 100%; box-sizing: border-box; margin-top: .5rem; padding: .7rem; border: 1px solid var(--border); border-radius: 6px; background: var(--bg2); color: var(--text); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9rem; line-height: 1.45; resize: vertical; }
    .status-ok { font-size: .85rem; color: #22c55e; margin: .5rem 0 0; }
    .section-highlight { animation: section-arrival 1.1s ease-out; }
    @keyframes section-arrival {
        0% { box-shadow: 0 0 0 2px var(--accent); border-color: var(--accent); }
        100% { box-shadow: 0 0 0 0 transparent; }
    }
    @media (prefers-reduced-motion: reduce) {
        .section-highlight { animation: none; box-shadow: 0 0 0 2px var(--accent); border-color: var(--accent); }
    }
    main { overflow-y: auto; padding: .9rem; padding-bottom: max(1rem, env(safe-area-inset-bottom)); flex: 1; }
    main > * { max-width: 760px; margin-left: auto; margin-right: auto; }
    .location-shortcuts { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
    .location-details-controls { position: relative; display: flow-root; }
    .location-details-toggle { position: absolute; top: .4rem; left: 44px; display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0; border-radius: 50%; background: #000; color: var(--text2); }
    .location-details-toggle:hover, .location-details-toggle.active { color: var(--accent); border-color: var(--accent); }
    .location-icon { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; }
    .suburb-shortcut { border-radius: 999px; background: #000; color: #fff; padding: .45rem .75rem; max-width: 100%; overflow-wrap: anywhere; }
    .suburb-shortcut.active { border-color: var(--accent); color: var(--accent); }
    .saved .form-actions { flex-wrap: wrap; }
    .nearby-strip { display: flex; flex-direction: column; gap: .55rem; }
    .nearby-header { display: flex; flex-wrap: wrap; align-items: center; gap: .45rem; }
    .nearby-strip h2 { margin: 0; flex-shrink: 0; }
    .nearby-strip .preview-limit { width: auto; flex-shrink: 0; padding: .35rem; }
    .nearby-grouping-toggle { flex-direction: row; align-items: center; gap: .3rem; margin: 0; flex-shrink: 0; cursor: pointer; }
    .nearby-grouping-toggle input { width: 20px; height: 20px; flex-shrink: 0; margin: 0; padding: 0; accent-color: var(--accent); cursor: pointer; }
    .nearby-tag-groups { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
    .nearby-pills { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
    .nearby-tag-group { border-radius: 999px; background: #000; color: #fff; padding: .35rem .65rem; }
    .nearby-tag-group.active { border-color: var(--accent); color: var(--accent); }
    .nearby-heading { border: 0; background: transparent; padding: 0; font: inherit; color: inherit; }
    .include-refresh { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0; flex-shrink: 0; }
    .include-refresh[aria-busy="true"] span { animation: include-refresh-spin 1s linear infinite; }
    @keyframes include-refresh-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .include-refresh[aria-busy="true"] span { animation: none; } }
    .include-loading-status { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .nearby-pill { display: inline-flex; align-items: center; gap: .35rem; max-width: 100%; min-width: 0; background: #000; border: 1px solid var(--border); border-radius: 999px; padding: .35rem .65rem; white-space: nowrap; }
    .nearby-pill-link { display: inline-flex; align-items: center; gap: .35rem; min-width: 0; padding: 0; border: 0; background: transparent; }
    .nearby-pill-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nearby-pill-tag { color: var(--accent); }
    button, select, input { font: inherit; color: var(--text); border: 1px solid var(--border); background: var(--bg2); border-radius: 6px; padding: .65rem; }
    button, select { cursor: pointer; } button:disabled { opacity: .5; cursor: default; }
    .back { border: 0; font-size: 1.35rem; padding: .3rem .6rem; } .primary { background: var(--accent); color: #fff; border-color: var(--accent); }
    label { display: flex; flex-direction: column; gap: .4rem; margin: .7rem 0; } select, input { width: 100%; min-width: 0; }
    .starting-point-toggle { flex-direction: row; align-items: center; gap: .6rem; cursor: pointer; }
    .recently-modified-toggle { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; flex-shrink: 0; padding: 0; }
    .recently-modified-toggle.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .recently-modified-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .starting-point-toggle input { appearance: none; position: relative; box-sizing: border-box; width: 44px; height: 26px; flex-shrink: 0; margin: 0; padding: 0; border-radius: 999px; cursor: pointer; }
    .starting-point-toggle input::before { content: ''; position: absolute; width: 18px; height: 18px; top: 3px; left: 3px; border-radius: 50%; background: var(--text2); }
    .starting-point-toggle input:checked { background: var(--accent); border-color: var(--accent); }
    .starting-point-toggle input:checked::before { transform: translateX(18px); background: #fff; }
    .starting-point-toggle input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .hint, .origin, footer, small { font-size: .85rem; color: var(--text2); line-height: 1.5; }
    .error { color: #dc2626; } .notice, .empty { padding: 1rem; border-radius: 6px; background: var(--bg2); }
    .filters, .stop-heading, .saved { display: flex; align-items: center; justify-content: space-between; gap: .8rem; }
    .filters { flex-wrap: wrap; }
    .filters label { flex-direction: row; align-items: center; } .filters select { width: auto; }
    .group-row { display: flex; align-items: flex-start; gap: .5rem; }
    .group-row .errand-group { flex: 1; min-width: 0; }
    .group-checkbox { width: 22px; height: 22px; flex-shrink: 0; margin: 0; padding: 0; accent-color: var(--accent); cursor: pointer; }
    .group-row > .group-checkbox { margin: .85rem 8px 0; }
    .errand-group > summary { display: flex; align-items: center; gap: .5rem; min-width: 0; }
    .errand-group > summary::before { content: "▸"; flex-shrink: 0; }
    .errand-group[open] > summary::before { content: "▾"; }
    .errand-group > summary::-webkit-details-marker { display: none; }
    .errand-group > summary strong { flex-shrink: 0; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .errand-group > summary span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: normal; }
    .stop, .saved { border: 1px solid var(--border); border-radius: 8px; margin-top: .8rem; padding: .9rem; }
    .stop-heading { align-items: flex-start; } .stop-heading p, .saved p { color: var(--text2); font-size: .85rem; margin: .2rem 0; }
    a { color: var(--accent); } .stop-heading a { flex-shrink: 0; font-size: .85rem; padding-top: .2rem; }
    ul { list-style: none; padding: 0; margin: .7rem 0 0; } li + li { border-top: 1px solid var(--border); }
    .errand { border: 0; background: transparent; text-align: left; width: 100%; display: flex; flex-direction: column; gap: .3rem; padding: .7rem 0; overflow-wrap: anywhere; }
    .source { font-size: .75rem; } footer { margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid var(--border); } footer p { margin: .3rem 0; }
    fieldset { padding: 0; border: 0; margin: 0; min-width: 0; } .coordinates { display: flex; gap: .7rem; } .coordinates label { flex: 1; min-width: 0; }
    .form-actions { display: flex; gap: .5rem; margin: .7rem 0; } .saved { flex-wrap: wrap; }
    .checklist-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .35rem; }
    .checklist-heading h2 { margin: 0; }
    .checklist-row { display: flex; gap: .5rem; align-items: center; }
    .checklist-row .errand { flex: 1; min-width: 0; }
    .checklist-row input[type="checkbox"] { width: 22px; height: 22px; flex-shrink: 0; margin: 0 8px; accent-color: var(--accent); }
    .note-mark { width: 38px; flex-shrink: 0; text-align: center; }
    .pause-task, .dismiss-task { width: 44px; height: 44px; flex-shrink: 0; font-size: 1.4rem; border: 0; background: transparent; }
    .resume-task { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; flex-shrink: 0; padding: 0; background: #000; }
    .pause-task { display: flex; align-items: center; justify-content: center; }
    .completed .errand > span { text-decoration: line-through; color: var(--text2); }
    .pause-actions { display: flex; flex-wrap: wrap; gap: .5rem; }
    .optional-tag-list li { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .5rem 0; overflow-wrap: anywhere; }
    .optional-tag-list strong { min-width: 0; }
    .optional-tag-list button { flex-shrink: 0; }
    summary { cursor: pointer; padding: .75rem 0; font-weight: 600; }
    .filters { margin-top: .35rem; padding-top: .45rem; border-top: 1px solid var(--border); }
    .filters label { margin: .2rem 0; }
    .filters .hint { margin: .2rem 0; }
    .coverage { font-weight: 600; line-height: 1.5; }
    .match-count { color: var(--accent); font-size: .85rem; margin: .6rem 0 0; }
    .unavailable { border: 1px solid var(--border); border-radius: 8px; background: #000; padding: .8rem; margin: .8rem 0; }
    .unavailable h3 { font-size: .95rem; margin: 0; }
    .needs-place, .visited-today { border: 1px solid var(--border); border-radius: 8px; padding: .8rem; margin: .8rem 0; }
    .needs-place h3, .visited-today h3 { font-size: .95rem; margin: 0; }
    .needs-place-row .errand { padding-bottom: .2rem; }
    .needs-place-items { margin: .2rem 0 0 1rem; padding-left: .7rem; border-left: 2px solid var(--border); }
    .day-stop .stop-heading { align-items: flex-start; }
    .stop-title { flex: 1; min-width: 0; }
    .stop-actions { display: flex; flex-direction: column; align-items: flex-end; gap: .4rem; flex-shrink: 0; }
    .visited-btn { padding: .45rem .6rem; min-height: 40px; }
    .return-visit { color: #d97706 !important; }
    .drag-handle { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 40px; min-height: 44px; padding: 0; border: 0; background: transparent; touch-action: none; user-select: none; cursor: grab; }
    .drag-handle:active { cursor: grabbing; }
    .day-stop.dragging { opacity: .5; }
    .day-stop.drop-target { outline: 2px solid var(--accent); outline-offset: -2px; }
    .day-errand-row { display: flex; flex-direction: column; }
    .day-errand-header { display: flex; align-items: center; gap: .5rem; }
    .day-errand-header .errand { flex: 1; min-width: 0; }
    .change-place { flex-shrink: 0; padding: .4rem .6rem; font-size: .85rem; }
    .errand.waiting-leg { opacity: .6; }
    .visit-number { font-weight: normal; font-size: .8em; }
    .day-heading { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
    .day-heading h2 { margin: 0; }
    .day-heading-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: .5rem; }
    .trip-report-link { color: var(--accent); padding: .25rem; }
    .rearrange-toggle { display: inline-flex; align-items: center; gap: .35rem; padding: .4rem .65rem; min-height: 40px; font-size: .9rem; }
    .rearrange-toggle.active { background: var(--accent); border-color: var(--accent); color: #fff; }
    .stop-pills { margin: .7rem 0 0; display: flex; flex-direction: column; gap: .4rem; }
    .stop-pills li + li { border-top: 0; }
    .stop-pill { display: flex; align-items: stretch; gap: .4rem; min-height: 44px; padding: 0; border: 1px solid var(--border); border-radius: 22px; background: var(--bg2); overflow: hidden; }
    .stop-pill.expanded { border-radius: 16px; }
    .stop-pill .drag-handle { align-self: center; }
    .stop-pill.dragging { opacity: .5; }
    .stop-pill.drop-target { outline: 2px solid var(--accent); outline-offset: -2px; }
    .stop-pill.return-pill { border-color: #d97706; }
    .remove-stop { flex-shrink: 0; align-self: center; width: 36px; height: 36px; padding: 0; border: 0; background: transparent; font-size: 1.3rem; }
    .stop-pill-expand { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; width: 36px; min-height: 44px; padding: 0; border: 0; border-left: 1px solid var(--border); border-radius: 0; background: var(--bg3); color: var(--text2); }
    .stop-pill-expand:hover, .stop-pill-expand.expanded { color: var(--accent); }
    .stop-pill-expand:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .visited-row { display: flex; align-items: center; gap: .6rem; padding: .5rem 0; }
    .visited-row span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .visited-detail { display: block; }
    .visited-heading { display: flex; align-items: center; justify-content: space-between; gap: .6rem; }
    .new-trip { padding: .4rem .7rem; min-height: 40px; flex-shrink: 0; }
    .visited-row button { padding: .4rem .7rem; }
    .tag-list { display: flex; flex-wrap: wrap; gap: .5rem; }
    .tag-list li { border: 0; }
    .tag-list button { display: flex; align-items: baseline; flex-wrap: wrap; gap: .4rem; padding: .65rem; min-height: 44px; text-align: left; }
    .tag-list button.chosen { border-color: var(--accent); }
    .tag-locations { border: 1px solid var(--border); border-radius: 8px; padding: .75rem; margin-top: .75rem; }
    .tag-location-list { max-height: 320px; overflow-y: auto; overscroll-behavior: contain; }
    .tag-location-list li { display: flex; align-items: flex-start; justify-content: space-between; gap: .75rem; padding: .75rem 0; overflow-wrap: anywhere; }
    .tag-location-list li > div { min-width: 0; }
    .tag-location-list p { font-size: .85rem; color: var(--text2); margin: .25rem 0 0; }
    .tag-location-list a { flex-shrink: 0; font-size: .85rem; padding: .25rem 0; }
    .tag-list span { color: var(--text2); font-size: .8rem; }
    @media(max-width: 420px) { .stop-heading { flex-direction: column; } main { padding: .75rem; } }
    @media(max-width: 420px) { .day-stop .stop-heading { flex-direction: row; flex-wrap: wrap; } .day-stop .stop-actions { flex-direction: row; align-items: center; justify-content: space-between; width: 100%; } }
</style>
