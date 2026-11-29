export type SearchMode = 'phrase' | 'and' | 'or';

/** Saving or removing a search is a preference change, so it stays out of undo. */
export const SAVED_SEARCHES_ORIGIN = Symbol('saved-searches');
/** How results are grouped: not at all, under each matching term, or by the exact set of matching terms. */
export type SearchGrouping = 'none' | 'term' | 'set';

export function isSearchGrouping(value: unknown): value is SearchGrouping {
	return value === 'none' || value === 'term' || value === 'set';
}

export interface SavedSearch {
	id: string;
	name: string;
	query: string;
	mode: SearchMode;
	uncheckedOnly: boolean;
	includeUnfinishedListItems: boolean;
	/** Leave lists out of the results; their unfinished items can still be included. */
	excludeLists: boolean;
	grouping: SearchGrouping;
}

export function restoreSavedSearches(value: unknown): SavedSearch[] {
	if (!Array.isArray(value)) return [];
	const searches: SavedSearch[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== 'object') continue;
		const { id, name, query, mode, uncheckedOnly, includeUnfinishedListItems, excludeLists, grouping } = entry;
		if (typeof id !== 'string' || typeof query !== 'string' || !query.trim()) continue;
		if (mode !== 'phrase' && mode !== 'and' && mode !== 'or') continue;
		searches.push({
			id, name: (typeof name === 'string' && name.trim()) || query.trim(), query, mode,
			uncheckedOnly: uncheckedOnly === true,
			includeUnfinishedListItems: includeUnfinishedListItems === true,
			excludeLists: excludeLists === true,
			grouping: mode !== 'phrase' && isSearchGrouping(grouping) ? grouping : 'none'
		});
	}
	return searches;
}

export function createSearchMatcher(query: string, mode: SearchMode): ((name: string) => boolean) | null {
	const text = query.trim().toLowerCase();
	if (!text) return null;
	if (mode === 'phrase') return (name) => name.toLowerCase().includes(text);

	const terms = text.split(/\s+/);
	return (name) => {
		const normalized = name.toLowerCase();
		const includesTerm = (term: string) => normalized.includes(term);
		return mode === 'and' ? terms.every(includesTerm) : terms.some(includesTerm);
	};
}

/** The distinct terms a query searches for, in the order they were typed. A phrase is one term. */
export function searchTerms(query: string, mode: SearchMode): string[] {
	const text = query.trim().toLowerCase();
	if (!text) return [];
	return mode === 'phrase' ? [text] : [...new Set(text.split(/\s+/))];
}

/** Indexes (into `terms`) of the terms a name contains, ascending. */
export function matchedTermIndexes(name: string, terms: string[]): number[] {
	const normalized = name.toLowerCase();
	return terms.flatMap((term, index) => normalized.includes(term) ? [index] : []);
}

export interface SearchGroup<T> {
	key: string;
	terms: string[];
	results: T[];
}

/**
 * Group results by matching term. 'term' puts a result under every term it
 * matches, in query order. 'set' uses the exact set of matching terms as the key,
 * most terms first, ties in query order. Results keep their order inside a group.
 * Results that match no term go in a final group with no terms.
 */
export function groupSearchResults<T>(results: T[], terms: string[], termIndexesOf: (result: T) => number[], grouping: Exclude<SearchGrouping, 'none'>): SearchGroup<T>[] {
	const groups = new Map<string, { indexes: number[]; results: T[] }>();
	const add = (indexes: number[], result: T) => {
		const key = indexes.join(',');
		const group = groups.get(key) ?? { indexes, results: [] };
		group.results.push(result);
		groups.set(key, group);
	};
	for (const result of results) {
		const indexes = [...new Set(termIndexesOf(result))].sort((a, b) => a - b);
		if (indexes.length === 0) add([], result);
		else if (grouping === 'term') for (const index of indexes) add([index], result);
		else add(indexes, result);
	}
	const compare = (a: number[], b: number[]) => {
		if (a.length === 0 || b.length === 0) return b.length - a.length;
		if (a.length !== b.length) return b.length - a.length;
		for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
		return 0;
	};
	return [...groups.values()]
		.sort((a, b) => compare(a.indexes, b.indexes))
		.map((group) => ({ key: group.indexes.join(','), terms: group.indexes.map((index) => terms[index]), results: group.results }));
}
