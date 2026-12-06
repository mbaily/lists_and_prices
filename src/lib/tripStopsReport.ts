import type { DayPlan } from './dayStops';
import { cleanErrandName, groupErrands } from './errandGroups';
import type { Errand } from './nearbyErrands';
import { sourceItemId } from './moveLegs';

export const TRIP_STOPS_REPORT_TITLE = 'Trip Stops';
export const TRIP_STOPS_EMPTY_MESSAGE = 'No trip stops or unassigned errands.';

function stopLine(name: string, errands: readonly Errand[], groupInherited = true) {
	return {
		name,
		count: groupErrands(errands.map(errand => ({ errand })), groupInherited).length,
		errands: errands.map(errand => ({
			name: cleanErrandName(errand.item.name) || errand.item.name.replace(/\s+/g, ' ').trim() || 'Untitled errand',
			itemId: errand.inclusion?.sourceItemId ?? sourceItemId(errand)
		}))
	};
}

export function tripStopsReportLines(plan: Pick<DayPlan, 'stops' | 'needsPlace' | 'unavailable'>, groupInherited = true) {
	const lines = plan.stops.map(stop => stopLine(stop.name, stop.errands, groupInherited));
	const unassigned = [...plan.needsPlace, ...plan.unavailable];
	if (unassigned.length > 0) lines.push(stopLine('Unassigned', unassigned, groupInherited));
	return lines;
}
