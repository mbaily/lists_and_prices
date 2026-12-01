import type { Folder, ListFolder, ListMeta } from './data';
import { compareOrder } from './hierarchy';
import { TRIP_STOP_RADII } from './tripStopRadius';

export type ReportTodoFilter = 'open' | 'completed' | 'all';

type Selector =
	| { kind: 'name' | 'id' | 'matching'; value: string }
	| { kind: 'range'; first: number; last: number }
	| { kind: 'last'; count: number }
	| { kind: 'all' | 'descendants' };

type IncludeClause = { target: 'workspace' | 'list'; depth: number };

type Statement =
	| {
		kind: 'selection';
		line: number;
		scope: 'root' | 'folders' | 'all-lists';
		folders: Selector[];
		workspaceFolderDepth?: number;
		listFolderDepth?: number;
		lists: Selector;
		todos: ReportTodoFilter;
	}
	| { kind: 'trip'; line: number; radius?: number };

export type SmartReportQuery = { contents: boolean; statements: Statement[] };

export const MAX_REPORT_QUERY_LENGTH = 20_000;
export const REPORT_QUERY_EXAMPLE = 'FOLDER "Daily Fecund & Cognitive Anchor Log" | FIRST 3 LISTS\nTRIP STOPS';

type Token = { text: string; quoted: boolean };

function tokenize(line: string): Token[] {
	const tokens: Token[] = [];
	const token = /\s+|"(?:[^"\\]|\\.)*"|[|/]|[^\s"|/]+/gy;
	let index = 0;
	while (index < line.length) {
		token.lastIndex = index;
		const match = token.exec(line);
		if (!match) throw new Error('Use double quotes around names and escape embedded quotes with a backslash.');
		const text = match[0];
		index = token.lastIndex;
		if (!text.trim()) continue;
		const quoted = text.startsWith('"');
		tokens.push({ text: quoted ? JSON.parse(text) : text, quoted });
	}
	return tokens;
}

class QueryLine {
	private index = 0;
	constructor(private tokens: Token[]) {}

	get done() { return this.index === this.tokens.length; }
	startsWith(keyword: string): boolean {
		const token = this.tokens[this.index];
		return !!token && !token.quoted && token.text.toUpperCase() === keyword;
	}

	take(keyword: string): boolean {
		if (!this.startsWith(keyword)) return false;
		this.index++;
		return true;
	}

	expect(keyword: string): void {
		if (!this.take(keyword)) throw new Error(`Expected ${keyword}.`);
	}

	private takeValue(allowBare = false): string {
		const token = this.tokens[this.index++];
		if (!token || (!token.quoted && !allowBare) || !token.text.trim()) throw new Error('Expected a nonempty value in double quotes.');
		return token.text;
	}

	private number(minimum = 1): number {
		const token = this.tokens[this.index++];
		const value = Number(token?.text);
		if (!token || token.quoted || !/^\d+$/.test(token.text) || !Number.isSafeInteger(value) || value < minimum) {
			throw new Error(minimum === 0 ? 'Depth must be a non-negative whole number.' : 'Positions and counts must be positive whole numbers.');
		}
		return value;
	}

	private entity(entity: 'FOLDER' | 'LIST'): void {
		if (!this.take(entity) && !this.take(entity + 'S')) throw new Error(`Expected ${entity} or ${entity}S.`);
	}

	selector(entity: 'FOLDER' | 'LIST'): Selector {
		if (this.take('ALL')) {
			const descendants = entity === 'FOLDER' && this.take('DESCENDANT');
			this.entity(entity);
			return { kind: descendants ? 'descendants' : 'all' };
		}
		if (this.take('NTH')) {
			const n = this.number();
			this.entity(entity);
			return { kind: 'range', first: n, last: n };
		}
		const first = this.take('FIRST') || this.take('TOP');
		if (first || this.take('LAST')) {
			const next = this.tokens[this.index];
			const count = !next?.quoted && /^\d+$/.test(next?.text ?? '') ? this.number() : 1;
			this.entity(entity);
			return first ? { kind: 'range', first: 1, last: count } : { kind: 'last', count };
		}
		this.entity(entity);
		if (this.take('ID')) return { kind: 'id', value: this.takeValue(true) };
		if (this.take('MATCHING')) return { kind: 'matching', value: this.takeValue() };
		if (this.take('NAME')) return { kind: 'name', value: this.takeValue() };
		const next = this.tokens[this.index];
		if (!next?.quoted && /^\d+$/.test(next?.text ?? '')) {
			const first = this.number();
			const last = this.take('TO') ? this.number() : first;
			if (last < first) throw new Error('The end of a range must be at or after its start.');
			return { kind: 'range', first, last };
		}
		return { kind: 'name', value: this.takeValue() };
	}

	private takeFolderWord(): boolean {
		return this.take('FOLDERS') || this.take('FOLDER') || this.take('SUBFOLDERS') || this.take('SUBFOLDER');
	}

	includeClause(): IncludeClause | null {
		if (!this.take('INCLUDE')) return null;
		let target: 'workspace' | 'list';
		if (this.take('WORKSPACE')) {
			if (!this.takeFolderWord()) throw new Error('Expected FOLDERS or SUBFOLDERS after WORKSPACE.');
			target = 'workspace';
		} else if (this.take('LIST')) {
			if (!this.takeFolderWord()) throw new Error('Expected FOLDERS or SUBFOLDERS after LIST.');
			target = 'list';
		} else if (this.take('SUBFOLDERS') || this.take('SUBFOLDER')) {
			target = 'workspace';
		} else {
			throw new Error('Expected WORKSPACE FOLDERS, LIST FOLDERS or SUBFOLDERS.');
		}
		const depth = this.take('DEPTH') ? this.number(0) : Infinity;
		return { target, depth };
	}

	todoFilter(): ReportTodoFilter {
		if (!this.take('WITH')) return 'open';
		let filter: ReportTodoFilter;
		if (this.take('ALL')) filter = 'all';
		else if (this.take('COMPLETED')) filter = 'completed';
		else { this.expect('OPEN'); filter = 'open'; }
		this.expect('TODOS');
		return filter;
	}

	tripRadius(): number | undefined {
		if (!this.take('WITHIN')) return undefined;
		const radius = this.number();
		this.take('KM');
		if (!TRIP_STOP_RADII.some(km => km === radius)) throw new Error('Trip radius must be 1, 2, 5, 10, 25 or 50 km.');
		return radius;
	}
}

export function parseSmartReportQuery(source: string): SmartReportQuery {
	if (source.length > MAX_REPORT_QUERY_LENGTH) throw new Error('The report query is too long.');
	const statements: Statement[] = [];
	let contents = false;
	let hasTrip = false;
	for (const [index, raw] of source.split(/\r?\n/).entries()) {
		const text = raw.trim();
		if (!text || text.startsWith('#') || text.startsWith('--')) continue;
		const line = index + 1;
		try {
			const input = new QueryLine(tokenize(text));
			if (input.take('TOC') || input.take('CONTENTS')) {
				contents = !input.take('OFF');
				if (contents) input.take('ON');
			} else if (input.take('TRIP')) {
				input.expect('STOPS');
				if (hasTrip) throw new Error('Include TRIP STOPS once per report.');
				hasTrip = true;
				statements.push({ kind: 'trip', line, radius: input.tripRadius() });
			} else {
				const folders: Selector[] = [];
				const root = input.take('ROOT');
				const standaloneList = input.startsWith('LIST') || input.startsWith('LISTS');
				if (standaloneList && !root) {
					const lists = input.selector('LIST');
					if (lists.kind === 'range') throw new Error('Put positional lists after a folder selector or ROOT.');
					let listFolderDepth: number | undefined;
					for (let clause = input.includeClause(); clause; clause = input.includeClause()) {
						if (clause.target === 'workspace') throw new Error('Use INCLUDE LIST FOLDERS for subfolders inside a list.');
						if (listFolderDepth !== undefined) throw new Error('Specify INCLUDE LIST FOLDERS once per statement.');
						listFolderDepth = clause.depth;
					}
					statements.push({ kind: 'selection', line, scope: 'all-lists', folders, listFolderDepth, lists, todos: input.todoFilter() });
				} else {
					if (!root) folders.push(input.selector('FOLDER'));
					while (input.take('/')) folders.push(input.selector('FOLDER'));
					let workspaceFolderDepth: number | undefined;
					let listFolderDepth: number | undefined;
					for (let clause = input.includeClause(); clause; clause = input.includeClause()) {
						if (clause.target === 'workspace') {
							if (workspaceFolderDepth !== undefined) throw new Error('Specify INCLUDE WORKSPACE FOLDERS once per statement.');
							workspaceFolderDepth = clause.depth;
						} else {
							if (listFolderDepth !== undefined) throw new Error('Specify INCLUDE LIST FOLDERS once per statement.');
							listFolderDepth = clause.depth;
						}
					}
					const hasListSelector = input.take('|');
					const lists = hasListSelector ? input.selector('LIST') : { kind: 'all' } as const;
					if (hasListSelector) {
						for (let clause = input.includeClause(); clause; clause = input.includeClause()) {
							if (clause.target === 'workspace') {
								throw new Error('Put INCLUDE WORKSPACE FOLDERS before |, or use INCLUDE LIST FOLDERS for subfolders inside a list.');
							}
							if (listFolderDepth !== undefined) throw new Error('Specify INCLUDE LIST FOLDERS once per statement.');
							listFolderDepth = clause.depth;
						}
					}
					statements.push({
						kind: 'selection', line, scope: root ? 'root' : 'folders',
						folders, workspaceFolderDepth, listFolderDepth, lists, todos: input.todoFilter()
					});
				}
			}
			if (!input.done) throw new Error('Unexpected text at the end of the statement.');
		} catch (error) {
			throw new Error(`Line ${line}: ${error instanceof Error ? error.message : 'Invalid query.'}`);
		}
	}
	if (!statements.length) throw new Error('Add a folder, ROOT or TRIP STOPS to the report.');
	return { contents, statements };
}

type SelectedList = { list: ListMeta; todos: ReportTodoFilter; listFolderDepth?: number };
type SelectedFolder = { kind: 'folder'; folder: Folder | null; lists: SelectedList[] };
export type QueryReportSection = SelectedFolder | Extract<Statement, { kind: 'trip' }>;

function select<T extends { id: string; name: string }>(values: T[], selector: Selector, entity: string): T[] {
	switch (selector.kind) {
		case 'all':
		case 'descendants': return values;
		case 'range': return values.slice(selector.first - 1, selector.last);
		case 'last': return values.slice(-selector.count);
		case 'id': return values.filter(value => value.id === selector.value);
		case 'matching': return values.filter(value => value.name.toLowerCase().includes(selector.value.toLowerCase()));
		case 'name': {
			const matches = values.filter(value => value.name.toLowerCase() === selector.value.toLowerCase());
			if (matches.length > 1) throw new Error(`${entity} "${selector.value}" is ambiguous. Use its ID or a more specific folder path.`);
			return matches;
		}
	}
}

function walkSubfolders<T extends { id: string }>(children: Map<string | null, T[]>, id: string | null, maxDepth = Infinity) {
	const result: { folder: T; depth: number }[] = [];
	if (maxDepth === 0) return result;
	const visited = new Set([id]);
	const stack = (children.get(id) ?? []).map(folder => ({ folder, depth: 1 })).reverse();
	while (stack.length) {
		const entry = stack.pop()!;
		if (visited.has(entry.folder.id)) continue;
		visited.add(entry.folder.id);
		result.push(entry);
		if (entry.depth >= maxDepth) continue;
		const subfolders = children.get(entry.folder.id) ?? [];
		for (let index = subfolders.length - 1; index >= 0; index--) stack.push({ folder: subfolders[index], depth: entry.depth + 1 });
	}
	return result;
}

export type ListReportNode<T> =
	| { kind: 'item'; item: T }
	| { kind: 'folder'; folderId: string; folderName: string; entries: ListReportNode<T>[] };

export function reportListFolders(folders: ListFolder[], listId: string, maxDepth: number | undefined) {
	if (!maxDepth) return [];
	const children = new Map<string | null, ListFolder[]>();
	for (const folder of folders.filter(folder => folder.listId === listId).sort(compareOrder)) {
		const parentId = folder.parentId ?? null;
		const siblings = children.get(parentId) ?? [];
		siblings.push(folder);
		children.set(parentId, siblings);
	}
	return walkSubfolders(children, null, maxDepth);
}

/** Interleave root items and included list folders by their shared saved order at each depth. */
export function buildListReportEntries<T>(
	itemsForFolder: (folderId: string | null) => { id: string; order: number; entries: T[] }[],
	listFolders: ListFolder[],
	listId: string,
	maxDepth: number | undefined
): ListReportNode<T>[] {
	const limit = maxDepth ?? 0;
	const childFolders = new Map<string | null, ListFolder[]>();
	if (limit > 0) {
		for (const folder of listFolders) {
			if (folder.listId !== listId) continue;
			const parentId = folder.parentId ?? null;
			const siblings = childFolders.get(parentId) ?? [];
			siblings.push(folder);
			childFolders.set(parentId, siblings);
		}
	}
	const visited = new Set<string | null>([null]);
	function build(folderId: string | null, depth: number): ListReportNode<T>[] {
		const folders = depth < limit ? (childFolders.get(folderId) ?? []).filter(folder => !visited.has(folder.id)) : [];
		const rows: (
			| { kind: 'item'; id: string; order: number; entries: T[] }
			| { kind: 'folder'; id: string; order: number; folder: ListFolder }
		)[] = [
			...itemsForFolder(folderId).map(row => ({ kind: 'item' as const, ...row })),
			...folders.map(folder => ({ kind: 'folder' as const, id: folder.id, order: folder.order, folder }))
		];
		rows.sort(compareOrder);
		const result: ListReportNode<T>[] = [];
		for (const row of rows) {
			if (row.kind === 'item') {
				for (const item of row.entries) result.push({ kind: 'item', item });
			} else {
				if (visited.has(row.folder.id)) continue;
				visited.add(row.folder.id);
				result.push({
					kind: 'folder',
					folderId: row.folder.id,
					folderName: row.folder.name,
					entries: build(row.folder.id, depth + 1)
				});
			}
		}
		return result;
	}
	return build(null, 0);
}

/** Folders and lists arrive with archived entries and dividers removed. */
export function resolveSmartReportQuery(query: SmartReportQuery, folders: Folder[], lists: ListMeta[]) {
	const orderedFolders = [...folders].sort((a, b) => a.order - b.order);
	const orderedLists = [...lists].sort((a, b) => a.order - b.order);
	const folderById = new Map(orderedFolders.map(folder => [folder.id, folder]));
	const children = new Map<string | null, Folder[]>();
	const listsByFolder = new Map<string | null, ListMeta[]>();
	for (const folder of orderedFolders) {
		const siblings = children.get(folder.parentId) ?? [];
		siblings.push(folder);
		children.set(folder.parentId, siblings);
	}
	for (const list of orderedLists) {
		const id = list.folderId ?? null;
		const siblings = listsByFolder.get(id) ?? [];
		siblings.push(list);
		listsByFolder.set(id, siblings);
	}
	const sections: QueryReportSection[] = [];
	const selectedFolders = new Map<string | null, SelectedFolder>();
	const selectedLists = new Map<string, SelectedList>();
	const messages: string[] = [];
	for (const statement of query.statements) {
		if (statement.kind === 'trip') { sections.push(statement); continue; }
		try {
			let matches: (Folder | null)[] = [null];
			for (const [index, selector] of statement.folders.entries()) {
				const found = new Map<string, Folder>();
				for (const parent of matches) {
					const id = parent?.id ?? null;
					const scoped = index > 0 || statement.scope === 'root' || selector.kind === 'range' || selector.kind === 'last' || selector.kind === 'all';
					const candidates = selector.kind === 'descendants' ? walkSubfolders(children, id).map(({ folder }) => folder)
						: scoped ? (children.get(id) ?? []) : orderedFolders;
					for (const candidate of select(candidates, selector, 'Folder')) found.set(candidate.id, candidate);
				}
				if (!found.size) throw new Error('No folders match this selector.');
				matches = [...found.values()];
			}
			if (statement.workspaceFolderDepth !== undefined) {
				const expanded = new Map<string | null, Folder | null>();
				for (const folder of matches) {
					const id = folder?.id ?? null;
					expanded.set(id, folder);
					for (const { folder: child } of walkSubfolders(children, id, statement.workspaceFolderDepth)) {
						expanded.set(child.id, child);
					}
				}
				matches = [...expanded.values()];
			}
			const matched = statement.scope === 'all-lists'
				? select(orderedLists, statement.lists, 'List').map(list => ({ folder: folderById.get(list.folderId) ?? null, lists: [list] }))
				: matches.map(folder => ({ folder, lists: select(listsByFolder.get(folder?.id ?? null) ?? [], statement.lists, 'List') }));
			if (!matched.some(entry => entry.lists.length) && statement.lists.kind !== 'all') throw new Error('No lists match this selector.');
			for (const result of matched) {
				const id = result.folder?.id ?? null;
				let group = selectedFolders.get(id);
				if (!group) {
					group = { kind: 'folder', folder: result.folder, lists: [] };
					selectedFolders.set(id, group);
					sections.push(group);
				}
				for (const list of result.lists) {
					const listFolderDepth = statement.listFolderDepth;
					const previous = selectedLists.get(list.id);
					if (previous) {
						if (listFolderDepth !== undefined) previous.listFolderDepth = Math.max(previous.listFolderDepth ?? 0, listFolderDepth);
						continue;
					}
					const selection = { list, todos: statement.todos, listFolderDepth };
					selectedLists.set(list.id, selection);
					group.lists.push(selection);
				}
			}
		} catch (error) {
			messages.push(`Line ${statement.line}: ${error instanceof Error ? error.message : 'Unable to select data.'}`);
		}
	}
	return { sections, messages };
}

export function isSmartReportQuery(source: unknown): source is string {
	if (typeof source !== 'string') return false;
	try { parseSmartReportQuery(source); return true; } catch { return false; }
}
