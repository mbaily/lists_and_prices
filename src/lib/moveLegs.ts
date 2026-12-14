import { extractTags } from './tags';
import { availableLocationTags, normalizeLocationTag, type RetailLocation } from './retailLocations';
import { readLocationOptionalTags } from './data';
import type { Errand, NearbyStop } from './nearbyErrands';
import type { DayPlan, DayStop } from './dayStops';

/**
 * Move errands: `Thing #a -> #b -> #c` is done in order, one leg per `->` group.
 *
 * - `->` (or `→`) counts only with whitespace, or the start or end of the text, on both sides.
 * - The place tags between arrows form a group; within a group they mean "any of these", as usual.
 * - Groups without a place tag are dropped. Fewer than two groups left: an ordinary errand.
 * - Other tags apply to the whole errand.
 * - Each leg is planned like an ordinary errand among its own group's places, but its stop must
 *   come at or after the previous leg's stop. When no such stop exists, the place is visited again.
 */
export interface MoveLeg { sourceId: string; index: number; count: number; active: boolean }

const ARROW_RE = /(?<=^|\s)(?:->|→)(?=\s|$)/;

/** Errand hashtags that name a place: location tags and location-free tags such as #errand. */
export function placeTagChecker(locations: readonly RetailLocation[]): (tag: string) => boolean {
    const tags = new Set([...readLocationOptionalTags(), ...availableLocationTags(locations).map(entry => entry.tag)].map(normalizeLocationTag));
    return tag => tags.has(normalizeLocationTag(tag));
}

/** Errand hashtags that match a real location (saved custom locations, catalogue stores, suburbs, derived categories). */
export function locationTagChecker(locations: readonly RetailLocation[]): (tag: string) => boolean {
    const tags = new Set(availableLocationTags(locations).map(entry => normalizeLocationTag(entry.tag)));
    return tag => tags.has(normalizeLocationTag(tag));
}

export function legId(sourceId: string, index: number): string {
    return `${sourceId}~leg${index + 1}`;
}

/** Place-tag groups for a move errand, or null when the text is not a move. */
export function moveTagGroups(name: string, isPlaceTag: (tag: string) => boolean): string[][] | null {
    const parts = name.split(ARROW_RE);
    if (parts.length < 2) return null;
    const groups = parts.map(part => extractTags(part).filter(tag => isPlaceTag(normalizeLocationTag(tag)))).filter(group => group.length > 0);
    return groups.length >= 2 ? groups : null;
}

/**
 * Splits move errands (`->`) into their remaining ordered legs, and expands non-move errands
 * with multiple real location hashtags into one entry per location tag so Trip stops shows
 * the errand at every tagged place.
 */
export function expandMoveLegs(
    errands: readonly Errand[],
    isPlaceTag: (tag: string) => boolean,
    legsDone: Readonly<Record<string, number>> = {},
    isLocationTag?: (tag: string) => boolean
): Errand[] {
    return errands.flatMap(errand => {
        if (!errand.inclusion) {
            const groups = moveTagGroups(errand.item.name, isPlaceTag);
            if (groups) {
                const count = groups.length;
                const done = Math.max(0, Math.min(Math.floor(legsDone[errand.item.id] ?? 0), count - 1));
                const others = errand.tags.filter(tag => !isPlaceTag(normalizeLocationTag(tag)));
                return groups.slice(done).map((group, offset): Errand => {
                    const index = done + offset;
                    return {
                        ...errand,
                        item: { ...errand.item, id: legId(errand.item.id, index), name: `(${index + 1}/${count}) ${errand.item.name}` },
                        tags: [...new Set([...group, ...others])],
                        leg: { sourceId: errand.item.id, index, count, active: index === done }
                    };
                });
            }
        }
        if (isLocationTag) {
            const locationTags: string[] = [];
            const seen = new Set<string>();
            for (const tag of errand.tags) {
                const normalized = normalizeLocationTag(tag);
                if (isLocationTag(normalized) && !seen.has(normalized)) {
                    seen.add(normalized);
                    locationTags.push(normalized);
                }
            }
            if (locationTags.length >= 2) {
                const others = errand.tags.filter(tag => !isPlaceTag(normalizeLocationTag(tag)));
                return locationTags.map((tag): Errand => ({
                    ...errand,
                    item: { ...errand.item, id: `${errand.item.id}~place:${tag}` },
                    tags: [...new Set([tag, ...others])],
                    sourceId: errand.item.id
                }));
            }
        }
        return [errand];
    });
}

/** The item id behind an errand, move leg, or multi-place expansion. */
export function sourceItemId(errand: Errand): string {
    return errand.leg?.sourceId ?? errand.sourceId ?? errand.item.id;
}

const baseKey = (stop: DayStop) => stop.repeatOf ?? stop.key;

/**
 * Puts each item's legs in order through the trip while keeping each place to a single stop.
 * A leg whose stop comes before its previous leg's stop first moves its whole stop after the
 * previous leg's stop when there is no later covering stop, no move-leg dependency cycle, and
 * either the user did not explicitly order the two stops that way or every errand on that stop
 * is waiting on an earlier leg. If another later stop already covers the leg, the leg moves
 * there. Otherwise the leg stays grouped under its existing single stop (never creating a
 * duplicate repeat visit). Stops left without errands are dropped, except ones you added.
 */
export function orderMoveLegs(plan: DayPlan, candidates: readonly NearbyStop[], order: readonly string[] = [], errands?: readonly Errand[]): DayPlan {
    const stops: DayStop[] = plan.stops.map(stop => ({ ...stop, errands: [...stop.errands] }));
    const covers = new Map<string, Set<string>>();
    for (const candidate of candidates) {
        for (const errand of candidate.errands) {
            if (!errand.leg) continue;
            const set = covers.get(errand.item.id) ?? new Set<string>();
            set.add(candidate.location.id);
            covers.set(errand.item.id, set);
        }
    }
    const legsBySource = new Map<string, Errand[]>();
    for (const stop of stops) {
        for (const errand of stop.errands) {
            if (!errand.leg) continue;
            const legs = legsBySource.get(errand.leg.sourceId) ?? [];
            legs.push(errand);
            legsBySource.set(errand.leg.sourceId, legs);
        }
    }
    for (const legs of legsBySource.values()) legs.sort((a, b) => a.leg!.index - b.leg!.index);

    const savedPosition = new Map(order.map((key, index) => [key, index]));
    const stopForLeg = (leg: Errand) => stops.findIndex(stop => stop.errands.includes(leg));
    const fitsLaterStop = (leg: Errand, from: DayStop, stop: DayStop) => stop !== from
        && baseKey(stop) !== baseKey(from)
        && !!stop.location
        && !stop.repeatOf
        && (covers.get(leg.item.id)?.has(stop.location.id) ?? false);

    /** True when earlier/other move-leg dependencies already require `start` to come before `goal`. */
    function hasDependencyPath(start: DayStop, goal: DayStop, currentLeg: Errand): boolean {
        if (start === goal) return true;
        const outgoing = new Map<DayStop, Set<DayStop>>();
        for (const legs of legsBySource.values()) {
            for (let i = 0; i + 1 < legs.length; i++) {
                // Ignore later return legs of the same item so its earlier legs can still order cleanly.
                if (legs[i].leg!.sourceId === currentLeg.leg!.sourceId && legs[i].leg!.index >= currentLeg.leg!.index) continue;
                const a = stopForLeg(legs[i]);
                const b = stopForLeg(legs[i + 1]);
                if (a < 0 || b < 0 || a === b) continue;
                const set = outgoing.get(stops[a]) ?? new Set<DayStop>();
                set.add(stops[b]);
                outgoing.set(stops[a], set);
            }
        }
        const visited = new Set<DayStop>([start]);
        const queue: DayStop[] = [start];
        while (queue.length > 0) {
            const current = queue.shift()!;
            for (const next of outgoing.get(current) ?? []) {
                if (next === goal) return true;
                if (!visited.has(next)) { visited.add(next); queue.push(next); }
            }
        }
        return false;
    }

    // Phase 1: Move whole stops after their prerequisite stop whenever doing so keeps legs
    // in order without creating a cycle or overriding an explicit drag.
    const maxMoves = Math.max(1, stops.length * stops.length);
    for (let moveCount = 0; moveCount < maxMoves; moveCount++) {
        let moved = false;
        for (const legs of legsBySource.values()) {
            let previous = -1;
            for (const leg of legs) {
                const at = stopForLeg(leg);
                if (at < 0) continue;
                if (at >= previous) { previous = at; continue; }
                const from = stops[at];
                const prevStop = stops[previous];
                const hasLaterCover = stops.some((stop, index) => index >= previous && fitsLaterStop(leg, from, stop));
                if (hasLaterCover || from.repeatOf) { previous = at; continue; }
                const userOrderedBefore = savedPosition.has(from.key)
                    && savedPosition.has(prevStop.key)
                    && savedPosition.get(from.key)! < savedPosition.get(prevStop.key)!;
                const allBlockedLegs = from.errands.length > 0 && from.errands.every(errand => Boolean(errand.leg && !errand.leg.active));
                const canMove = (!userOrderedBefore || (allBlockedLegs && !from.added)) && !hasDependencyPath(from, prevStop, leg);
                if (canMove) {
                    stops.splice(at, 1);
                    stops.splice(previous, 0, from);
                    moved = true;
                    break;
                }
                previous = at;
            }
            if (moved) break;
        }
        if (!moved) break;
    }

    // Phase 2: If another later stop already in the trip covers an out-of-order leg, move the leg there.
    // Never create duplicate repeat visits for the same place.
    const touched = new Set<DayStop>();
    for (const legs of legsBySource.values()) {
        let previous = -1;
        for (const leg of legs) {
            const at = stopForLeg(leg);
            if (at < 0) continue;
            if (at >= previous) { previous = at; continue; }
            const from = stops[at];
            const target = stops.findIndex((stop, index) => index >= previous && fitsLaterStop(leg, from, stop));
            if (target < 0) { previous = at; continue; }
            from.errands = from.errands.filter(errand => errand !== leg);
            touched.add(from);
            stops[target].errands.push(leg);
            previous = target;
        }
    }

    const legSortOrder = (errand: Errand) => errand.leg ? errand.leg.index : 0;
    const explicitOrder = errands ? new Map(errands.map((errand, index) => [errand.item.id, index])) : null;
    const candidateOrderByLocation = new Map(
        candidates.map(candidate => [candidate.location.id, new Map(candidate.errands.map((errand, index) => [errand.item.id, index]))])
    );
    const sortStopErrands = (stop: DayStop): Errand[] => {
        const fallbackOrder = stop.location ? candidateOrderByLocation.get(stop.location.id) : undefined;
        const posMap = explicitOrder ?? fallbackOrder;
        return stop.errands
            .map((errand, index) => ({ errand, index }))
            .sort((a, b) => {
                const legDiff = legSortOrder(a.errand) - legSortOrder(b.errand);
                if (legDiff !== 0) return legDiff;
                if (posMap) {
                    const aPos = posMap.get(a.errand.item.id);
                    const bPos = posMap.get(b.errand.item.id);
                    if (aPos !== undefined && bPos !== undefined && aPos !== bPos) return aPos - bPos;
                }
                return a.index - b.index;
            })
            .map(({ errand }) => errand);
    };
    return {
        ...plan,
        stops: stops
            .filter(stop => stop.errands.length > 0 || stop.added || !touched.has(stop))
            .map(stop => ({ ...stop, errands: sortStopErrands(stop) }))
    };
}
