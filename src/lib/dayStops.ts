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
}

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

function fromNearby(stop: NearbyStop, returnVisit: boolean): DayStop {
    return { key: stop.location.id, name: stop.location.name, location: stop.location, distanceKm: stop.distanceKm, errands: stop.errands, returnVisit };
}

/**
 * Live plan for today. Unvisited places cover errands first; a place already
 * visited today is only suggested again when nowhere else covers an errand.
 * Your dragged order wins; stops you have not placed yet go at the end.
 */
export function planDayStops({ stops, errands, isLocationOptional, places, visited, order }: {
    stops: readonly NearbyStop[];
    errands: readonly Errand[];
    isLocationOptional: (errand: Errand) => boolean;
    places: Readonly<Record<string, string>>;
    visited: ReadonlySet<string>;
    order: readonly string[];
}): DayPlan {
    const reachable = new Set(stops.flatMap(stop => stop.errands.map(errand => errand.item.id)));
    const placed = errands.filter(errand => isLocationOptional(errand) && !!places[errand.item.id]?.trim());
    const placedIds = new Set(placed.map(errand => errand.item.id));
    const needsPlace = errands.filter(errand => isLocationOptional(errand) && !placedIds.has(errand.item.id) && !reachable.has(errand.item.id));
    const needsPlaceIds = new Set(needsPlace.map(errand => errand.item.id));
    const locationErrands = errands.filter(errand => !placedIds.has(errand.item.id) && !needsPlaceIds.has(errand.item.id));
    const usable = stops.map(stop => ({ ...stop, errands: stop.errands.filter(errand => !placedIds.has(errand.item.id)) }))
        .filter(stop => stop.errands.length > 0);

    const fresh = suggestStops(usable.filter(stop => !visited.has(stop.location.id)), locationErrands);
    const again = suggestStops(usable.filter(stop => visited.has(stop.location.id)), fresh.unavailable);

    const typed = new Map<string, DayStop>();
    for (const errand of placed) {
        const name = places[errand.item.id].replace(/\s+/g, ' ').trim();
        const key = placeKey(name);
        const stop = typed.get(key) ?? { key, name, location: null, distanceKm: null, errands: [], returnVisit: visited.has(key) };
        stop.errands.push(errand);
        typed.set(key, stop);
    }

    const planned = [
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
