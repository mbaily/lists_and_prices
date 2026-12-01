import type { DayPlan } from './dayStops';
import { cleanErrandName, groupErrands } from './errandGroups';
import type { Errand } from './nearbyErrands';
import { sourceItemId } from './moveLegs';

export const TRIP_STOPS_REPORT_TITLE = 'Trip Stops';
export const TRIP_STOP_RADII = [1, 2, 5, 10, 25, 50] as const;
export const DEFAULT_TRIP_STOP_RADIUS = 5;

function stopLine(name: string, errands: readonly Errand[]) {
	return {
		name,
		count: groupErrands(errands.map(errand => ({ errand }))).length,
		errands: errands.map(errand => ({
			name: cleanErrandName(errand.item.name) || errand.item.name.replace(/\s+/g, ' ').trim() || 'Untitled errand',
			itemId: errand.inclusion?.sourceItemId ?? sourceItemId(errand)
		}))
	};
}

export function tripStopsReportLines(plan: Pick<DayPlan, 'stops' | 'needsPlace' | 'unavailable'>) {
	const lines = plan.stops.map(stop => stopLine(stop.name, stop.errands));
	const unassigned = [...plan.needsPlace, ...plan.unavailable];
	if (unassigned.length > 0) lines.push(stopLine('Unassigned', unassigned));
	return lines;
}
