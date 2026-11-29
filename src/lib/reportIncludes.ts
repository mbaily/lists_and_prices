import { billSections, type BillSection } from './billsInclude';
import { calendarSections, type CalendarSection } from './calendarInclude';
import { findIncludeTokens } from './includeTokens';
import { splitWithTags, type NameSegment } from './tags';

export type ReportInclude =
	| { type: 'bills'; section: BillSection }
	| { type: 'calendar'; section: CalendarSection };
export type ReportNamePart = NameSegment | { type: 'include'; include: ReportInclude; label: string };

function asInclude(type: 'bills' | 'calendar', section: string): ReportInclude | undefined {
	if (type === 'bills') return Object.hasOwn(billSections, section) ? { type, section: section as BillSection } : undefined;
	return Object.hasOwn(calendarSections, section) ? { type, section: section as CalendarSection } : undefined;
}

export function reportIncludeLabel(include: ReportInclude): string {
	return include.type === 'bills'
		? `Bills: ${billSections[include.section]}`
		: `Calendar: ${calendarSections[include.section]}`;
}

/** Item text with each known [[bills:…]] / [[calendar:…]] token replaced by a labelled part. */
export function reportNameParts(name: string): ReportNamePart[] {
	return splitWithTags(name).flatMap((part): ReportNamePart[] => {
		if (part.type !== 'text') return [part];
		const result: ReportNamePart[] = [];
		let last = 0;
		for (const token of findIncludeTokens(part.value)) {
			const include = asInclude(token.type, token.section);
			if (!include) continue;
			if (token.index > last) result.push({ type: 'text', value: part.value.slice(last, token.index) });
			result.push({ type: 'include', include, label: reportIncludeLabel(include) });
			last = token.index + token.length;
		}
		if (last < part.value.length) result.push({ type: 'text', value: part.value.slice(last) });
		return result;
	});
}

/** The distinct includes an item's text asks for, in the order they appear. */
export function reportIncludes(name: string): ReportInclude[] {
	const found: ReportInclude[] = [];
	for (const token of findIncludeTokens(name)) {
		const include = asInclude(token.type, token.section);
		if (include && !found.some(entry => entry.type === include.type && entry.section === include.section)) found.push(include);
	}
	return found;
}

/** Plain text for Copy as text: tokens read as their section labels. */
export function reportPlainName(name: string): string {
	let text = '';
	let last = 0;
	for (const token of findIncludeTokens(name)) {
		const include = asInclude(token.type, token.section);
		if (!include) continue;
		text += name.slice(last, token.index) + reportIncludeLabel(include);
		last = token.index + token.length;
	}
	return text + name.slice(last);
}
