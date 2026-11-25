export type NearbySectionId =
    | 'nearby'
    | 'filter'
    | 'choose-place'
    | 'trip-stops'
    | 'tasks'
    | 'paused'
    | 'alternatives'
    | 'locations'
    | 'location-free'
    | 'hashtags';

export interface NearbyIndexItem {
    id: NearbySectionId;
    label: string;
}

export interface NearbyIndexCounts {
    needsPlace: number;
    stops: number;
    tasks: number;
    paused: number;
    hasPaused: boolean;
    alternatives: number;
    locations: number;
    locationFree: number;
}

/** Section chips in exact top-to-bottom page order, omitting empty optional sections. */
export function buildNearbyIndex(counts: NearbyIndexCounts): NearbyIndexItem[] {
    const items: NearbyIndexItem[] = [
        { id: 'nearby', label: 'Nearby' },
        { id: 'filter', label: 'Filter' },
    ];
    if (counts.needsPlace > 0) items.push({ id: 'choose-place', label: `Choose place (${counts.needsPlace})` });
    items.push({ id: 'trip-stops', label: `Trip stops (${counts.stops})` });
    items.push({ id: 'tasks', label: `Tasks (${counts.tasks})` });
    if (counts.hasPaused) items.push({ id: 'paused', label: `Paused (${counts.paused})` });
    if (counts.alternatives > 0) items.push({ id: 'alternatives', label: `Alternatives (${counts.alternatives})` });
    items.push({ id: 'locations', label: `Locations (${counts.locations})` });
    items.push({ id: 'location-free', label: `Location-free (${counts.locationFree})` });
    items.push({ id: 'hashtags', label: 'Hashtags' });
    return items;
}

/** Pick the active section chip from each section's top offset relative to the scroll viewport. */
export function activeNearbySection(
    items: readonly NearbyIndexItem[],
    tops: Readonly<Partial<Record<NearbySectionId, number>>>,
    atBottom: boolean,
    threshold = 32
): NearbySectionId {
    if (items.length === 0) return 'nearby';
    if (atBottom) return items[items.length - 1].id;
    let current = items[0].id;
    for (const item of items) {
        const top = tops[item.id];
        if (top !== undefined && top <= threshold) current = item.id;
    }
    return current;
}
