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
    /** Every errand here was open when you last left this place, and nowhere else covers it. */
    returnVisit: boolean;
    /** You added this stop yourself; it stays in the trip without errands. */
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

/** What a visit rules out: errands open when you left, and errands given up on after a return visit. */
export interface StopVisit { errandIds?: readonly string[]; exhaustedIds?: readonly string[] }

export function placeKey(name: string): string {
    return 'place:' + name.replace(/\s+/g, ' ').trim().toLowerCase();
}

function fromNearby(stop: NearbyStop, returnVisit: boolean, added = false): DayStop {
    return { key: stop.location.id, name: stop.location.name, location: stop.location, distanceKm: stop.distanceKm, errands: stop.errands, returnVisit, added };
}

/**
 * Live plan for the current trip. A visit rules a place out only for the errands
 * that were open when you left it, so new errands can still go there. A place is
 * suggested again for a ruled-out errand only when nowhere else covers it, and
 * not at all once you have come back for it and still not finished it.
 * Your dragged order wins; stops you have not placed yet go at the end.
 */
export function planDayStops({ stops, errands, isLocationOptional, places, visits, order, added = [] }: {
    stops: readonly NearbyStop[];
    errands: readonly Errand[];
    isLocationOptional: (errand: Errand) => boolean;
    places: Readonly<Record<string, string>>;
    visits: Readonly<Record<string, StopVisit>>;
    order: readonly string[];
    added?: readonly AddedStop[];
}): DayPlan {
    const ruledOut = (key: string, id: string) => visits[key]?.errandIds?.includes(id) ?? false;
    const exhausted = (key: string, id: string) => visits[key]?.exhaustedIds?.includes(id) ?? false;
    const reachable = new Set(stops.flatMap(stop => stop.errands.map(errand => errand.item.id)));
    const placed = errands.filter(errand => isLocationOptional(errand) && !!places[errand.item.id]?.trim());
    const placedIds = new Set(placed.map(errand => errand.item.id));
    const needsPlace = errands.filter(errand => isLocationOptional(errand) && !placedIds.has(errand.item.id) && !reachable.has(errand.item.id));
    const needsPlaceIds = new Set(needsPlace.map(errand => errand.item.id));
    const locationErrands = errands.filter(errand => !placedIds.has(errand.item.id) && !needsPlaceIds.has(errand.item.id));
    const usable = stops.map(stop => ({ ...stop, errands: stop.errands.filter(errand => !placedIds.has(errand.item.id)) }))
        .filter(stop => stop.errands.length > 0);
    const notRuledOut = (stop: NearbyStop) => ({ ...stop, errands: stop.errands.filter(errand => !ruledOut(stop.location.id, errand.item.id)) });

    // Places you added come first: they take every errand they can cover.
    const addedKeys = new Set(added.map(stop => stop.key));
    const taken = new Set<string>();
    const chosen: DayStop[] = [];
    for (const stop of added) {
        if (stop.key.startsWith('place:')) continue;
        const match = usable.find(candidate => candidate.location.id === stop.key);
        const own = (match ? notRuledOut(match).errands : []).filter(errand => !taken.has(errand.item.id) && !needsPlaceIds.has(errand.item.id));
        // A visited place you added stays only while it has errands you have not tried there.
        if (visits[stop.key] && !own.length) continue;
        for (const errand of own) taken.add(errand.item.id);
        if (match) chosen.push(fromNearby({ ...match, errands: own }, false, true));
        else chosen.push({ key: stop.key, name: stop.location?.name ?? stop.name, location: stop.location, distanceKm: stop.distanceKm, errands: [], returnVisit: false, added: true });
    }
    const remaining = locationErrands.filter(errand => !taken.has(errand.item.id));
    const others = usable.filter(stop => !addedKeys.has(stop.location.id))
        .map(stop => notRuledOut({ ...stop, errands: stop.errands.filter(errand => !taken.has(errand.item.id)) }))
        .filter(stop => stop.errands.length > 0);
    const fresh = suggestStops(others, remaining);
    // Errands nowhere else covers go back to a place that ruled them out, unless you already came back for them.
    const againStops = usable.map(stop => ({ ...stop, errands: stop.errands.filter(errand => ruledOut(stop.location.id, errand.item.id) && !exhausted(stop.location.id, errand.item.id)) }))
        .filter(stop => stop.errands.length > 0);
    const again = suggestStops(againStops, fresh.unavailable);

    const typed = new Map<string, DayStop>();
    const typedUnavailable: Errand[] = [];
    for (const errand of placed) {
        const name = places[errand.item.id].replace(/\s+/g, ' ').trim();
        const key = placeKey(name);
        if (exhausted(key, errand.item.id)) { typedUnavailable.push(errand); continue; }
        const stop = typed.get(key) ?? { key, name, location: null, distanceKm: null, errands: [], returnVisit: true, added: addedKeys.has(key) };
        stop.errands.push(errand);
        stop.returnVisit &&= ruledOut(key, errand.item.id);
        typed.set(key, stop);
    }

    for (const stop of added) {
        if (!stop.key.startsWith('place:') || visits[stop.key] || typed.has(stop.key)) continue;
        typed.set(stop.key, { key: stop.key, name: stop.name, location: null, distanceKm: null, errands: [], returnVisit: false, added: true });
    }

    // A place already in the plan for new errands also takes its return errands: you are going there anyway.
    const planned: DayStop[] = [...chosen, ...fresh.suggested.map(stop => fromNearby(stop, false))];
    for (const stop of again.suggested) {
        const existing = planned.find(entry => entry.key === stop.location.id);
        if (existing) existing.errands = [...existing.errands, ...stop.errands];
        else planned.push(fromNearby(stop, true));
    }
    planned.push(...[...typed.values()].sort((a, b) => a.name.localeCompare(b.name)));
    const position = new Map(order.map((key, index) => [key, index]));
    const sorted = planned.map((stop, index) => ({ stop, index }))
        .sort((a, b) => (position.get(a.stop.key) ?? Infinity) - (position.get(b.stop.key) ?? Infinity) || a.index - b.index)
        .map(({ stop }) => stop);
    return { stops: sorted, needsPlace, unavailable: [...again.unavailable, ...typedUnavailable], alternatives: fresh.alternatives };
}
