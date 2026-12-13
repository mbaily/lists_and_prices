import { isItemDone, isListEffectivelyArchived, readCustomLocations, readLocationOptionalTags, type Item, type ListMeta, type Folder } from './data';
import { extractTags } from './tags';
import { availableLocationTags, distanceKm, matchingLocationTags, normalizeLocationTag, validCoordinates, type Coordinates, type RetailLocation } from './retailLocations';
import type { StartingLocation } from './startingLocation';
import catalogue from './locations/melbourne.json';
import { suburbLocations } from './suburbLocations';
import { buildItemTreeOrder } from './hierarchy';
import type { MoveLeg } from './moveLegs';

export interface Errand {
    item: Item;
    list: ListMeta;
    tags: string[];
    inheritsListTags?: boolean;
    inclusion?: { sourceItemId: string; type: 'bills' | 'calendar' };
    leg?: MoveLeg;
    /** Original item id when an errand is expanded across multiple location tags for Trip stops. */
    sourceId?: string;
    /** All expanded errand ids represented by this row after deduplicating same-stop tag matches. */
    coveredIds?: string[];
}
export interface NearbyStop { location: RetailLocation; distanceKm: number | null; errands: Errand[] }
export interface SuggestedStops { suggested: NearbyStop[]; alternatives: NearbyStop[]; unavailable: Errand[] }

export function locationOptionalTag(errand: Errand): string | undefined {
    const tags = readLocationOptionalTags();
    return errand.tags.map(normalizeLocationTag).find(tag => tags.includes(tag));
}

/** User-defined location-free errands work without a saved destination. */
export function isLocationOptionalErrand(errand: Errand): boolean {
    return locationOptionalTag(errand) !== undefined;
}

/** Individual pauses and hashtag-wide pauses are independent. */
export function isErrandPaused(errand: Errand, pausedTags: readonly string[], pausedItemIds: readonly string[] = []): boolean {
    if (pausedItemIds.length > 0 && pausedItemIds.includes(errand.item.id)) return true;
    const paused = new Set(pausedTags.map(normalizeLocationTag));
    return errand.tags.some(tag => paused.has(normalizeLocationTag(tag)));
}

function compareStops(a: NearbyStop, b: NearbyStop): number {
    if (a.distanceKm !== null || b.distanceKm !== null) {
        return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.location.id.localeCompare(b.location.id);
    }
    return a.location.name.localeCompare(b.location.name) || a.location.id.localeCompare(b.location.id);
}

/** Greedy item coverage, then distance (or name without an origin). */
export function suggestStops(stops: NearbyStop[], errands: Errand[]): SuggestedStops {
    const reachable = new Set(stops.flatMap(stop => stop.errands.map(errand => errand.item.id)));
    const uncovered = new Set(reachable);
    const selected: NearbyStop[] = [];
    while (uncovered.size) {
        let best: NearbyStop | undefined;
        let bestCount = 0;
        for (const stop of stops) {
            const count = new Set(stop.errands.filter(errand => uncovered.has(errand.item.id)).map(errand => errand.item.id)).size;
            if (count > bestCount || (count === bestCount && count > 0 && best && compareStops(stop, best) < 0)) {
                best = stop;
                bestCount = count;
            }
        }
        if (!best) break;
        selected.push(best);
        for (const errand of best.errands) uncovered.delete(errand.item.id);
    }
    // Later choices can make an earlier stop unnecessary. Keep coverage while removing it.
    for (let i = selected.length - 1; i >= 0; i--) {
        const others = new Set(selected.filter((_, index) => index !== i).flatMap(stop => stop.errands.map(errand => errand.item.id)));
        if (selected[i].errands.every(errand => others.has(errand.item.id))) selected.splice(i, 1);
    }
    const assigned = new Set<string>();
    const suggested = [...selected].sort(compareStops).map(stop => ({
        ...stop,
        errands: stop.errands.filter(errand => {
            if (assigned.has(errand.item.id)) return false;
            assigned.add(errand.item.id);
            return true;
        })
    }));
    const selectedIds = new Set(selected.map(stop => stop.location.id));
    return {
        suggested,
        alternatives: stops.filter(stop => !selectedIds.has(stop.location.id)).sort(compareStops),
        unavailable: errands.filter(errand => !reachable.has(errand.item.id))
    };
}

const defaultLocations: RetailLocation[] = [...catalogue.locations, ...suburbLocations];

/** Built-in Melbourne retail shops and suburb centres, optionally excluded per device. */
export function activeLocations(customLocations: readonly RetailLocation[], useBuiltInMelbourne: boolean): RetailLocation[] {
    return useBuiltInMelbourne ? [...defaultLocations, ...customLocations] : [...customLocations];
}

/**
 * Resolve effective starting-location filtering for this device without mutating Yjs.
 * When built-in Melbourne suburbs are ignored, a synced suburb starting point behaves like No filter.
 */
export function effectiveStartingFilter(
    savedLocation: StartingLocation | null,
    locationFilterEnabled: boolean,
    useBuiltInMelbourne: boolean
): { filterEnabled: boolean; location: StartingLocation | null } {
    if (!useBuiltInMelbourne && savedLocation?.source === 'suburb') {
        return { filterEnabled: false, location: null };
    }
    return { filterEnabled: locationFilterEnabled, location: savedLocation };
}

/** Only recognized errand tags qualify; unrelated item tags on todos still inherit list tags, while notes require their own errand tag. */
export function collectErrands(items: Item[], lists: ListMeta[], folders: Folder[], includeCompleted = false, locations: readonly RetailLocation[] = [...defaultLocations, ...readCustomLocations()]): Errand[] {
    const errandTags = new Set([...readLocationOptionalTags(), ...availableLocationTags(locations).map(entry => entry.tag)]);
    const availableLists = new Map(lists.filter(list => list.type !== 'divider' && !isListEffectivelyArchived(list, folders)).map(list => [list.id, list]));
    const folderMap = new Map(folders.map(folder => [folder.id, folder]));
    const itemsByList = new Map<string, Item[]>();
    for (const item of items) {
        const siblings = itemsByList.get(item.listId) ?? [];
        siblings.push(item);
        itemsByList.set(item.listId, siblings);
    }
    // Use the full tree before removing headings or completed parents, so
    // surviving children retain their position in the source list.
    const orderedItems = [...itemsByList.values()].flatMap(listItems => buildItemTreeOrder(listItems).map(row => row.item));
    return orderedItems.flatMap(item => {
        const list = availableLists.get(item.listId);
        if (!list || item.heading || (!includeCompleted && !item.note && isItemDone(item, folderMap.get(list.folderId)))) return [];
        const itemTags = extractTags(item.name);
        const hasOwnErrandTag = itemTags.some(tag => errandTags.has(normalizeLocationTag(tag)));
        // Notes and subnotes only enter errands when explicitly tagged with a recognized errand hashtag.
        if (item.note && !hasOwnErrandTag) return [];
        const inheritsListTags = !hasOwnErrandTag;
        // Completing a parent list hides its inherited errand, not explicitly tagged tasks.
        if (list.done && inheritsListTags) return [];
        const tags = inheritsListTags ? [...new Set([...itemTags, ...extractTags(list.name)])] : itemTags;
        return tags.some(tag => errandTags.has(normalizeLocationTag(tag)))
            ? [{ item, list, tags, inheritsListTags }] : [];
    });
}

/** A null origin matches destinations without any location or radius filter. */
export function nearbyStops(locations: RetailLocation[], origin: Coordinates | null, radiusKm: number, errands: Errand[]): NearbyStop[] {
    if (origin !== null && (!validCoordinates(origin) || !Number.isFinite(radiusKm) || radiusKm <= 0)) return [];
    return locations.flatMap(location => {
        if (!validCoordinates(location)) return [];
        const distance = origin === null ? null : distanceKm(origin, location);
        if (distance !== null && distance > radiusKm) return [];
        const matches = errands.filter(errand => matchingLocationTags(errand.tags, location).length > 0);
        return matches.length ? [{ location, distanceKm: distance, errands: matches }] : [];
    }).sort(compareStops);
}
