import { suggestStops, type Errand, type NearbyStop } from './nearbyErrands';
import { distanceKm, validCoordinates, type Coordinates, type RetailLocation } from './retailLocations';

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
    /** A later visit to the same place, needed to keep a move errand's legs in order. */
    repeatOf?: string;
    visitNumber?: number;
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

/** Normalize a place name for matching: ignore case, punctuation and extra spaces. */
export function normalizePlaceName(name: string): string {
    const stripped = name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return stripped || name.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function placeKey(name: string): string {
    return 'place:' + normalizePlaceName(name);
}

function fromNearby(stop: NearbyStop, returnVisit: boolean, added = false): DayStop {
    return { key: stop.location.id, name: stop.location.name, location: stop.location, distanceKm: stop.distanceKm, errands: stop.errands, returnVisit, added };
}

/** Merge duplicate multi-place expansions of the same source item within one stop (preserving all covered ids). */
function dedupeMultiPlaceErrands(errands: readonly Errand[]): Errand[] {
    const result: Errand[] = [];
    const seenIds = new Set<string>();
    const bySource = new Map<string, number>();
    for (const errand of errands) {
        if (seenIds.has(errand.item.id)) continue;
        seenIds.add(errand.item.id);
        if (errand.sourceId) {
            const existingIndex = bySource.get(errand.sourceId);
            if (existingIndex !== undefined) {
                const existing = result[existingIndex];
                const merged = [...new Set([...(existing.coveredIds ?? [existing.item.id]), ...(errand.coveredIds ?? [errand.item.id])])];
                result[existingIndex] = { ...existing, coveredIds: merged };
                continue;
            }
            bySource.set(errand.sourceId, result.length);
        }
        result.push(errand);
    }
    return result;
}

/**
 * Live plan for the current trip. A visit rules a place out only for the errands
 * that were open when you left it, so new errands can still go there. A place is
 * suggested again for a ruled-out errand only when nowhere else covers it, and
 * not at all once you have come back for it and still not finished it.
 * Stops with the same normalized name merge into one stop (keeping saved location
 * coordinates when available). Your dragged order wins; new stops go at the end.
 */
export function planDayStops({ stops, errands, isLocationOptional, places, visits, order, added = [], customLocations = [], origin = null }: {
    stops: readonly NearbyStop[];
    errands: readonly Errand[];
    isLocationOptional: (errand: Errand) => boolean;
    places: Readonly<Record<string, string>>;
    visits: Readonly<Record<string, StopVisit>>;
    order: readonly string[];
    added?: readonly AddedStop[];
    customLocations?: readonly RetailLocation[];
    origin?: Coordinates | null;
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
    const unavailableIds = new Set(fresh.unavailable.map(errand => errand.item.id));
    const againStops = usable.map(stop => ({ ...stop, errands: stop.errands.filter(errand => unavailableIds.has(errand.item.id) && ruledOut(stop.location.id, errand.item.id) && !exhausted(stop.location.id, errand.item.id)) }))
        .filter(stop => stop.errands.length > 0);
    const again = suggestStops(againStops, fresh.unavailable);

    // A place already in the plan for new errands also takes its return errands: you are going there anyway.
    // Merge any stops with the same normalized place name so each place appears at most once.
    const planned: DayStop[] = [];
    const plannedByName = new Map<string, DayStop>();
    const addPlanned = (stop: DayStop) => {
        const norm = normalizePlaceName(stop.name);
        const existing = planned.find(entry => entry.key === stop.key) ?? plannedByName.get(norm);
        if (existing) {
            for (const errand of stop.errands) {
                if (!existing.errands.some(entry => entry.item.id === errand.item.id)) {
                    existing.errands = [...existing.errands, errand];
                }
            }
            if (!stop.returnVisit) existing.returnVisit = false;
            if (stop.added) existing.added = true;
            return;
        }
        planned.push(stop);
        plannedByName.set(norm, stop);
    };
    for (const stop of chosen) addPlanned(stop);
    for (const stop of fresh.suggested) addPlanned(fromNearby(stop, false));
    for (const stop of again.suggested) addPlanned(fromNearby(stop, true));
    const customByName = new Map<string, RetailLocation>();
    for (const location of customLocations) {
        const norm = normalizePlaceName(location.name);
        if (!customByName.has(norm)) customByName.set(norm, location);
    }

    const customLinked = new Map<string, DayStop>();
    const typed = new Map<string, DayStop>();
    const typedUnavailable: Errand[] = [];
    for (const errand of placed) {
        const name = places[errand.item.id].replace(/\s+/g, ' ').trim();
        const norm = normalizePlaceName(name);
        const tKey = 'place:' + norm;
        const existingPlanned = plannedByName.get(norm);
        if (existingPlanned) {
            const isExhausted = exhausted(existingPlanned.key, errand.item.id) || (tKey !== existingPlanned.key && exhausted(tKey, errand.item.id));
            if (isExhausted) { typedUnavailable.push(errand); continue; }
            const isRuledOut = ruledOut(existingPlanned.key, errand.item.id) || (tKey !== existingPlanned.key && ruledOut(tKey, errand.item.id));
            if (!existingPlanned.errands.some(entry => entry.item.id === errand.item.id)) {
                existingPlanned.errands = [...existingPlanned.errands, errand];
            }
            if (!isRuledOut) existingPlanned.returnVisit = false;
            continue;
        }
        const matchedCustom = customByName.get(norm);
        if (matchedCustom) {
            const cKey = matchedCustom.id;
            const isExhausted = exhausted(cKey, errand.item.id) || exhausted(tKey, errand.item.id);
            if (isExhausted) { typedUnavailable.push(errand); continue; }
            const isRuledOut = ruledOut(cKey, errand.item.id) || ruledOut(tKey, errand.item.id);
            const km = origin && validCoordinates(origin) && validCoordinates(matchedCustom) ? distanceKm(origin, matchedCustom) : null;
            const stop = customLinked.get(norm) ?? { key: cKey, name: matchedCustom.name, location: matchedCustom, distanceKm: km, errands: [], returnVisit: true, added: addedKeys.has(cKey) };
            stop.errands.push(errand);
            stop.returnVisit &&= isRuledOut;
            customLinked.set(norm, stop);
            continue;
        }
        if (exhausted(tKey, errand.item.id)) { typedUnavailable.push(errand); continue; }
        const stop = typed.get(tKey) ?? { key: tKey, name, location: null, distanceKm: null, errands: [], returnVisit: true, added: addedKeys.has(tKey) };
        stop.errands.push(errand);
        stop.returnVisit &&= ruledOut(tKey, errand.item.id);
        typed.set(tKey, stop);
    }

    for (const stop of added) {
        if (!stop.key.startsWith('place:') || visits[stop.key]) continue;
        const norm = normalizePlaceName(stop.name);
        const tKey = 'place:' + norm;
        if (plannedByName.has(norm) || customLinked.has(norm) || typed.has(tKey)) continue;
        typed.set(tKey, { key: stop.key, name: stop.name, location: null, distanceKm: null, errands: [], returnVisit: false, added: true });
    }

    planned.push(...[...customLinked.values(), ...typed.values()].sort((a, b) => a.name.localeCompare(b.name)));
    const errandPosition = new Map(errands.map((errand, index) => [errand.item.id, index]));
    const sortErrands = (list: readonly Errand[]) => list
        .map((errand, index) => ({ errand, order: errandPosition.get(errand.item.id) ?? Infinity, index }))
        .sort((a, b) => a.order - b.order || a.index - b.index)
        .map(({ errand }) => errand);
    const position = new Map(order.map((key, index) => [key, index]));
    const sorted = planned.map((stop, index) => ({ stop: { ...stop, errands: dedupeMultiPlaceErrands(sortErrands(stop.errands)) }, index }))
        .sort((a, b) => (position.get(a.stop.key) ?? Infinity) - (position.get(b.stop.key) ?? Infinity) || a.index - b.index)
        .map(({ stop }) => stop);
    return { stops: sorted, needsPlace, unavailable: dedupeMultiPlaceErrands(sortErrands([...again.unavailable, ...typedUnavailable])), alternatives: fresh.alternatives };
}
