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
 * Splits move errands into their remaining legs. `legsDone` holds how many legs of each item
 * are done this trip (capped so at least the last leg remains). Done legs are left out; the
 * first remaining leg is active, later ones wait for it.
 */
export function expandMoveLegs(errands: readonly Errand[], isPlaceTag: (tag: string) => boolean, legsDone: Readonly<Record<string, number>> = {}): Errand[] {
    return errands.flatMap(errand => {
        if (errand.inclusion) return [errand];
        const groups = moveTagGroups(errand.item.name, isPlaceTag);
        if (!groups) return [errand];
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
    });
}

/** The item id behind an errand or one of its legs. */
export function sourceItemId(errand: Errand): string {
    return errand.leg?.sourceId ?? errand.item.id;
}

const baseKey = (stop: DayStop) => stop.repeatOf ?? stop.key;

/**
 * Puts each item's legs in order through the trip. A leg whose stop comes before its previous
 * leg's stop first moves its whole stop after the previous leg's stop when there is no later
 * covering stop, no move-leg dependency cycle, and either the user did not explicitly order the
 * two stops that way or every errand on that stop is waiting on an earlier leg. Otherwise the
 * leg moves to the first later stop that covers it, or to a repeat visit of its place placed
 * after the previous leg's stop (or where you dragged that repeat visit, if that still keeps
 * the order). Stops left without errands are dropped, except ones you added.
 */
export function orderMoveLegs(plan: DayPlan, candidates: readonly NearbyStop[], order: readonly string[] = []): DayPlan {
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
    const fitsExisting = (leg: Errand, from: DayStop, stop: DayStop) => baseKey(stop) === baseKey(from)
        || (!!stop.location && !stop.repeatOf && (covers.get(leg.item.id)?.has(stop.location.id) ?? false));

    /** True when move-leg dependencies already require `start` to come before `goal` (so moving `start` after `goal` would form a cycle). */
    function hasDependencyPath(start: DayStop, goal: DayStop): boolean {
        if (start === goal) return true;
        const outgoing = new Map<DayStop, Set<DayStop>>();
        for (const legs of legsBySource.values()) {
            for (let i = 0; i + 1 < legs.length; i++) {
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

    // Phase 1: Move whole stops after their prerequisite stop whenever doing so avoids
    // splitting a place into two visits without creating a cycle or overriding an explicit drag.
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
                const hasLaterCover = stops.some((stop, index) => index >= previous && fitsExisting(leg, from, stop));
                if (hasLaterCover || from.repeatOf) { previous = at; continue; }
                const userOrderedBefore = savedPosition.has(from.key)
                    && savedPosition.has(prevStop.key)
                    && savedPosition.get(from.key)! < savedPosition.get(prevStop.key)!;
                const allBlockedLegs = from.errands.length > 0 && from.errands.every(errand => Boolean(errand.leg && !errand.leg.active));
                const canMove = (!userOrderedBefore || (allBlockedLegs && !from.added)) && !hasDependencyPath(from, prevStop);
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

    // Phase 2: Resolve any remaining out-of-order legs (genuine cycles or explicit user order)
    // by moving them to a later covering stop or inserting a repeat visit.
    const touched = new Set<DayStop>();
    for (const legs of legsBySource.values()) {
        let previous = -1;
        for (const leg of legs) {
            const at = stopForLeg(leg);
            if (at < 0) continue;
            if (at >= previous) { previous = at; continue; }
            const from = stops[at];
            let target = stops.findIndex((stop, index) => index >= previous && fitsExisting(leg, from, stop));
            if (target < 0) {
                const visitNumber = 1 + stops.filter(stop => baseKey(stop) === baseKey(from)).length;
                const key = `${baseKey(from)}~visit${visitNumber}`;
                const repeat: DayStop = { ...from, key, errands: [], returnVisit: false, added: false, repeatOf: baseKey(from), visitNumber };
                target = previous + 1;
                const saved = savedPosition.get(key);
                if (saved !== undefined) {
                    const later = stops.findIndex((stop, index) => index >= target && (savedPosition.get(stop.key) ?? Infinity) > saved);
                    target = later < 0 ? stops.length : later;
                }
                stops.splice(target, 0, repeat);
            }
            const source = stops.find(stop => stop.errands.includes(leg))!;
            source.errands = source.errands.filter(errand => errand !== leg);
            touched.add(source);
            stops[target].errands.push(leg);
            previous = target;
        }
    }

    // Phase 3: Drop empty touched stops and re-normalize repeat visit numbers if a first visit was dropped.
    const remaining = stops.filter(stop => stop.errands.length > 0 || stop.added || !touched.has(stop));
    const seenByBase = new Map<string, number>();
    const normalized = remaining.map(stop => {
        const base = baseKey(stop);
        const count = (seenByBase.get(base) ?? 0) + 1;
        seenByBase.set(base, count);
        if (count === 1) {
            if (!stop.repeatOf && stop.visitNumber === undefined) return stop;
            const { repeatOf: _r, visitNumber: _v, ...rest } = stop;
            return { ...rest, key: base };
        }
        return { ...stop, key: `${base}~visit${count}`, repeatOf: base, visitNumber: count };
    });
    return { ...plan, stops: normalized };
}
