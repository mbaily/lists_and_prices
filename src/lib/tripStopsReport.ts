import type { DayPlan } from './dayStops';
import { cleanErrandName, groupErrands } from './errandGroups';
import type { Errand } from './nearbyErrands';
import { sourceItemId } from './moveLegs';

export const TRIP_STOPS_REPORT_TITLE = 'Trip Stops';
export const TRIP_STOPS_EMPTY_MESSAGE = 'No trip stops or unassigned errands.';
export const TRIP_STOPS_ERRAND_MARKER = '▸';

export type TripStopsReportRow = {
	name: string;
	count: number;
	errands: Array<{ name: string; itemId: string }>;
};

function stopLine(name: string, errands: readonly Errand[], groupInherited = true): TripStopsReportRow {
	return {
		name,
		count: groupErrands(errands.map(errand => ({ errand })), groupInherited).length,
		errands: errands.map(errand => ({
			name: cleanErrandName(errand.item.name) || errand.item.name.replace(/\s+/g, ' ').trim() || 'Untitled errand',
			itemId: errand.inclusion?.sourceItemId ?? sourceItemId(errand)
		}))
	};
}

export function tripStopsReportLines(plan: Pick<DayPlan, 'stops' | 'needsPlace' | 'unavailable'>, groupInherited = true): TripStopsReportRow[] {
	const lines = plan.stops.map(stop => stopLine(stop.visitNumber ? `${stop.name} · visit ${stop.visitNumber}` : stop.name, stop.errands, groupInherited));
	const unassigned = [...plan.needsPlace, ...plan.unavailable];
	if (unassigned.length > 0) lines.push(stopLine('Unassigned', unassigned, groupInherited));
	return lines;
}

export function formatTripStopsReportText(rows: readonly TripStopsReportRow[], onePerLine = false): string {
	const separator = ' • ';
	const lines = onePerLine
		? rows.flatMap(row => [
			`${row.name}${separator}${row.count}`,
			...row.errands.map(errand => `  ${TRIP_STOPS_ERRAND_MARKER} ${errand.name}`)
		])
		: rows.map(row => [row.name, row.count, ...row.errands.map(errand => errand.name)].join(separator));
	return [TRIP_STOPS_REPORT_TITLE, '', ...(lines.length ? lines : [TRIP_STOPS_EMPTY_MESSAGE])].join('\n');
}

function escapeHtml(value: string): string {
	return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function renderTripStopsSnapshotItems(rows: readonly TripStopsReportRow[], onePerLine = false): string {
	const dot = '<span class="trip-stop-separator"> • </span>';
	return rows.map(row => {
		if (!onePerLine) {
			const errands = row.errands.map(errand => dot + escapeHtml(errand.name)).join('');
			return `<li class="trip-stop-line"><strong>${escapeHtml(row.name)}</strong>${dot}<span class="trip-stop-count">${row.count}</span>${errands}</li>`;
		}
		const header = `<div class="trip-stop-header"><strong>${escapeHtml(row.name)}</strong>${dot}<span class="trip-stop-count">${row.count}</span></div>`;
		const errands = row.errands.length
			? `<ul class="trip-stop-errands">${row.errands.map(errand => `<li class="trip-stop-errand"><span class="trip-stop-marker" aria-hidden="true">${TRIP_STOPS_ERRAND_MARKER}</span><span>${escapeHtml(errand.name)}</span></li>`).join('')}</ul>`
			: '';
		return `<li class="trip-stop-line trip-stop-line-stacked">${header}${errands}</li>`;
	}).join('');
}
