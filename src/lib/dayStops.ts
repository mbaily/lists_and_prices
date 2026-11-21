import { suggestStops, type Errand, type NearbyStop } from './nearbyErrands';
import type { RetailLocation } from './retailLocations';

/**
 * One place to go today. Catalogue and saved locations use their location id
 * as the key; places typed in for location-free errands use `place:<name>`.
 */
export interface DayStop {
    key: string;
    name: string;
    location: RetailLocation | null;
    distanceKm: number | null;
    errands: Errand[];
    /** Already marked visited today, but nowhere else can cover these errands. */
    returnVisit: boolean;
    /** You added this stop yourself; it stays in today's plan without errands. */
    added: boolean;
}

export interface AddedStop { key: string; name: string; location: RetailLocation | null; distanceKm: number | null }

export interface DayPlan {
    stops: DayStop[];
    /** Location-free errands still waiting for you to choose a place. */
    needsPlace: Errand[];
    unavailable: Errand[];
    alternatives: NearbyStop[];
}

export function placeKey(name: string): string {
    return 'place:' + name.replace(/\s+/g, ' ').trim().toLowerCase();
}

function fromNearby(stop: NearbyStop, returnVisit: boolean, added = false): DayStop {
    return { key: stop.location.id, name: stop.location.name, location: stop.location, distanceKm: stop.distanceKm, errands: stop.errands, returnVisit, added };
}

/**
 * Live plan for today. Unvisited places cover errands first; a place already
 * visited today is only suggested again when nowhere else covers an errand.
 * Your dragged order wins; stops you have not placed yet go at the end.
 */
export function planDayStops({ stops, errands, isLocationOptional, places, visited, order, added = [] }: {
    stops: readonly NearbyStop[];
    errands: readonly Errand[];
    isLocationOptional: (errand: Errand) => boolean;
    places: Readonly<Record<string, string>>;
    visited: ReadonlySet<string>;
    order: readonly string[];
    added?: readonly AddedStop[];
}): DayPlan {
    const reachable = new Set(stops.flatMap(stop => stop.errands.map(errand => errand.item.id)));
    const placed = errands.filter(errand => isLocationOptional(errand) && !!places[errand.item.id]?.trim());
    const placedIds = new Set(placed.map(errand => errand.item.id));
    const needsPlace = errands.filter(errand => isLocationOptional(errand) && !placedIds.has(errand.item.id) && !reachable.has(errand.item.id));
    const needsPlaceIds = new Set(needsPlace.map(errand => errand.item.id));
    const locationErrands = errands.filter(errand => !placedIds.has(errand.item.id) && !needsPlaceIds.has(errand.item.id));
    const usable = stops.map(stop => ({ ...stop, errands: stop.errands.filter(errand => !placedIds.has(errand.item.id)) }))
        .filter(stop => stop.errands.length > 0);

    // Places you added come first: they take every errand they can cover.
    const addedKeys = new Set(added.map(stop => stop.key));
    const taken = new Set<string>();
    const chosen: DayStop[] = [];
    for (const stop of added) {
        if (visited.has(stop.key)) continue;
        const match = usable.find(candidate => candidate.location.id === stop.key);
        const own = (match?.errands ?? []).filter(errand => !taken.has(errand.item.id) && !needsPlaceIds.has(errand.item.id));
        for (const errand of own) taken.add(errand.item.id);
        if (match) chosen.push(fromNearby({ ...match, errands: own }, false, true));
        else if (!stop.key.startsWith('place:')) chosen.push({ key: stop.key, name: stop.location?.name ?? stop.name, location: stop.location, distanceKm: stop.distanceKm, errands: [], returnVisit: false, added: true });
    }
    const remaining = locationErrands.filter(errand => !taken.has(errand.item.id));
    const others = usable.filter(stop => !addedKeys.has(stop.location.id))
        .map(stop => ({ ...stop, errands: stop.errands.filter(errand => !taken.has(errand.item.id)) }))
        .filter(stop => stop.errands.length > 0);
    const fresh = suggestStops(others.filter(stop => !visited.has(stop.location.id)), remaining);
    const again = suggestStops(usable.filter(stop => visited.has(stop.location.id)), fresh.unavailable);

    const typed = new Map<string, DayStop>();
    for (const errand of placed) {
        const name = places[errand.item.id].replace(/\s+/g, ' ').trim();
        const key = placeKey(name);
        const stop = typed.get(key) ?? { key, name, location: null, distanceKm: null, errands: [], returnVisit: visited.has(key), added: addedKeys.has(key) };
        stop.errands.push(errand);
        typed.set(key, stop);
    }

    for (const stop of added) {
        if (!stop.key.startsWith('place:') || visited.has(stop.key) || typed.has(stop.key)) continue;
        typed.set(stop.key, { key: stop.key, name: stop.name, location: null, distanceKm: null, errands: [], returnVisit: false, added: true });
    }
    const planned = [
        ...chosen,
        ...fresh.suggested.map(stop => fromNearby(stop, false)),
        ...again.suggested.map(stop => fromNearby(stop, true)),
        ...[...typed.values()].sort((a, b) => a.name.localeCompare(b.name))
    ];
    const position = new Map(order.map((key, index) => [key, index]));
    const sorted = planned.map((stop, index) => ({ stop, index }))
        .sort((a, b) => (position.get(a.stop.key) ?? Infinity) - (position.get(b.stop.key) ?? Infinity) || a.index - b.index)
        .map(({ stop }) => stop);
    return { stops: sorted, needsPlace, unavailable: again.unavailable, alternatives: fresh.alternatives };
}
