/**
 * Human-readable candidate building, path formatting, and multi-term search
 * for the Wiki Editor's "Insert Link" dialog (Wiki pages, Todos/Notes, Lists).
 * Pure module with type-only data imports so it can be unit-tested directly.
 */
import type { Folder, Item, ListFolder, ListMeta } from '../data';
import type { WikiPage } from './data';
import { getNamespace, getPageBaseName } from './namespaces';
import { listFolderPath } from '../listFolders';

export interface LinkSearchData {
	pages: WikiPage[];
	folders: Folder[];
	lists: ListMeta[];
	listFolders: ListFolder[];
	items: Item[];
	currentPageId?: string;
}

export interface WikiLinkCandidate {
	id: string;
	title: string;
	context: string;
	fullContext: string;
	kind: 'page' | 'item-page' | 'list-page';
	isNote?: boolean;
	archived?: boolean;
	linkTarget: string;
	linkLabel: string;
	searchText: string;
}

export interface ItemLinkCandidate {
	id: string;
	title: string;
	context: string;
	fullContext: string;
	isNote: boolean;
	done: boolean;
	archived: boolean;
	linkLabel: string;
	searchText: string;
}

export interface ListLinkCandidate {
	id: string;
	title: string;
	context: string;
	fullContext: string;
	archived: boolean;
	done: boolean;
	linkLabel: string;
	searchText: string;
}

export interface FilteredLinkResults<T> {
	items: T[];
	total: number;
}

const PATH_SEP = ' › ';

/** Compact a deep breadcrumb path while keeping the root folder and closest segments. */
export function formatCompactPath(segments: string[], maxSegments = 4): string {
	const clean = segments.map((s) => s.trim()).filter(Boolean);
	if (clean.length <= maxSegments) return clean.join(PATH_SEP);
	const tailCount = Math.max(1, maxSegments - 2);
	return [clean[0], '…', ...clean.slice(-tailCount)].join(PATH_SEP);
}

/** First non-empty line, single-spaced, for crisp single-line display titles. */
export function cleanDisplayTitle(text: string): string {
	const firstLine = text
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	return (firstLine ?? '').replace(/\s+/g, ' ').trim();
}

/** Clean label suitable for DokuWiki [[target|label]] syntax (no brackets/tags/pipes). */
export function cleanLinkLabel(text: string, fallback = ''): string {
	const cleaned = cleanDisplayTitle(text)
		.replace(/#(?!\d+(?!\w))\w+/g, '')
		.replace(/\[\[.*?\]\]/g, '')
		.replace(/[|\]]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return cleaned || fallback;
}

/** Format a DokuWiki link target for an existing wiki page.
 *  Dedicated entity wiki pages (item:/list:/folder:) need the explicit `wiki::`
 *  prefix so DokuWiki opens the wiki page instead of jumping to the entity itself. */
export function formatWikiLinkTarget(targetSlug: string, currentPageId?: string): string {
	if (
		targetSlug.startsWith('item:') ||
		targetSlug.startsWith('list:') ||
		targetSlug.startsWith('folder:')
	) {
		return `wiki::${targetSlug}`;
	}
	if (currentPageId && getNamespace(currentPageId) !== '') {
		return `:${targetSlug}`;
	}
	return targetSlug;
}

function workspaceFolderSegments(
	foldersById: ReadonlyMap<string, Folder>,
	folderId: string | null | undefined
): string[] {
	const segments: string[] = [];
	const visited = new Set<string>();
	let curr = folderId ?? null;
	while (curr && !visited.has(curr)) {
		visited.add(curr);
		const folder = foldersById.get(curr);
		if (!folder) break;
		if (folder.name?.trim()) segments.unshift(folder.name.trim());
		curr = folder.parentId;
	}
	return segments;
}

function isFolderArchived(
	foldersById: ReadonlyMap<string, Folder>,
	folderId: string | null | undefined
): boolean {
	const visited = new Set<string>();
	let curr = folderId ?? null;
	while (curr && !visited.has(curr)) {
		visited.add(curr);
		const folder = foldersById.get(curr);
		if (!folder) break;
		if (folder.archived) return true;
		curr = folder.parentId;
	}
	return false;
}

function isItemClosed(item: Item, folder: Folder | undefined): boolean {
	if (item.note) return false;
	if (item.cancelled) return true;
	const checkboxes = folder?.checkboxes;
	if (checkboxes && checkboxes.length > 0) {
		const lastId = checkboxes[checkboxes.length - 1].id;
		return Boolean(item.checks?.[lastId]);
	}
	return Boolean(item.checked);
}

function isRawEntitySlug(value: string, pageId: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) return true;
	if (trimmed === pageId) return true;
	return /^(item|list|folder):[a-z0-9_-]{8,}$/i.test(trimmed);
}

export function buildWikiLinkCandidates(data: LinkSearchData): WikiLinkCandidate[] {
	const foldersById = new Map(data.folders.map((f) => [f.id, f]));
	const listsById = new Map(data.lists.map((l) => [l.id, l]));
	const listFoldersById = new Map(data.listFolders.map((lf) => [lf.id, lf]));
	const itemsById = new Map(data.items.map((i) => [i.id, i]));

	const candidates: WikiLinkCandidate[] = [];

	for (const page of data.pages) {
		if (data.currentPageId && page.id === data.currentPageId) continue;

		if (page.id.startsWith('item:')) {
			const itemId = page.id.slice(5).trim();
			const item = itemsById.get(itemId);
			const list = item ? listsById.get(item.listId) : undefined;
			const archived = Boolean(
				list && (list.archived || isFolderArchived(foldersById, list.folderId))
			);
			const itemName = item ? cleanDisplayTitle(item.name) : '';
			const title = !isRawEntitySlug(page.title, page.id)
				? cleanDisplayTitle(page.title)
				: itemName || 'Removed todo';
			const prefix = item?.note ? 'Note wiki' : 'Todo wiki';

			const locationSegments: string[] = [];
			if (list) {
				locationSegments.push(...workspaceFolderSegments(foldersById, list.folderId));
				if (list.name?.trim()) locationSegments.push(list.name.trim());
				if (item?.listFolderId) {
					locationSegments.push(
						...listFolderPath(listFoldersById, item.listFolderId).map((lf) => lf.name.trim())
					);
				}
			}

			const context =
				locationSegments.length > 0
					? `${prefix} · ${formatCompactPath(locationSegments)}`
					: item
						? prefix
						: `${prefix} · item removed`;
			const fullContext =
				locationSegments.length > 0 ? `${prefix} · ${locationSegments.join(PATH_SEP)}` : context;

			candidates.push({
				id: page.id,
				title,
				context,
				fullContext,
				kind: 'item-page',
				isNote: Boolean(item?.note),
				archived,
				linkTarget: formatWikiLinkTarget(page.id, data.currentPageId),
				linkLabel: cleanLinkLabel(title, itemName || 'Wiki page'),
				searchText: `${title} ${itemName} ${fullContext}`.toLowerCase()
			});
			continue;
		}

		if (page.id.startsWith('list:')) {
			const listId = page.id.slice(5).trim();
			const list = listsById.get(listId);
			const archived = Boolean(
				list && (list.archived || isFolderArchived(foldersById, list.folderId))
			);
			const listName = list ? cleanDisplayTitle(list.name) : '';
			const title = !isRawEntitySlug(page.title, page.id)
				? cleanDisplayTitle(page.title)
				: listName || 'Removed list';
			const folderSegments = list ? workspaceFolderSegments(foldersById, list.folderId) : [];

			const context =
				folderSegments.length > 0
					? `List wiki · ${formatCompactPath(folderSegments)}`
					: list
						? 'List wiki'
						: 'List wiki · list removed';
			const fullContext =
				folderSegments.length > 0 ? `List wiki · ${folderSegments.join(PATH_SEP)}` : context;

			candidates.push({
				id: page.id,
				title,
				context,
				fullContext,
				kind: 'list-page',
				archived,
				linkTarget: formatWikiLinkTarget(page.id, data.currentPageId),
				linkLabel: cleanLinkLabel(title, listName || 'List wiki'),
				searchText: `${title} ${listName} ${fullContext}`.toLowerCase()
			});
			continue;
		}

		const title = cleanDisplayTitle(page.title) || getPageBaseName(page.id) || page.id;
		const ns = getNamespace(page.id);
		const nsSegments = ns ? ns.split(':') : [];
		const context = nsSegments.length > 0 ? formatCompactPath(nsSegments) : '';
		const fullContext = nsSegments.length > 0 ? nsSegments.join(PATH_SEP) : '';

		candidates.push({
			id: page.id,
			title,
			context,
			fullContext,
			kind: 'page',
			archived: false,
			linkTarget: formatWikiLinkTarget(page.id, data.currentPageId),
			linkLabel: cleanLinkLabel(title, page.id),
			searchText: `${title} ${page.id} ${fullContext}`.toLowerCase()
		});
	}

	const kindRank: Record<WikiLinkCandidate['kind'], number> = {
		page: 0,
		'list-page': 1,
		'item-page': 2
	};

	candidates.sort((a, b) => {
		if (kindRank[a.kind] !== kindRank[b.kind]) return kindRank[a.kind] - kindRank[b.kind];
		if (Boolean(a.archived) !== Boolean(b.archived)) return a.archived ? 1 : -1;
		const byTitle = a.title.localeCompare(b.title);
		if (byTitle !== 0) return byTitle;
		return a.fullContext.localeCompare(b.fullContext);
	});

	return candidates;
}

export function buildListLinkCandidates(data: LinkSearchData): ListLinkCandidate[] {
	const foldersById = new Map(data.folders.map((f) => [f.id, f]));
	const candidates: ListLinkCandidate[] = [];

	for (const list of data.lists) {
		if (list.type === 'divider') continue;
		const title = cleanDisplayTitle(list.name) || 'Untitled List';
		const folderSegments = workspaceFolderSegments(foldersById, list.folderId);
		const archived = list.archived || isFolderArchived(foldersById, list.folderId);
		const context = folderSegments.length > 0 ? formatCompactPath(folderSegments) : '';
		const fullContext = folderSegments.join(PATH_SEP);

		candidates.push({
			id: list.id,
			title,
			context,
			fullContext,
			archived,
			done: Boolean(list.done),
			linkLabel: cleanLinkLabel(title, list.id),
			searchText: `${title} ${fullContext}`.toLowerCase()
		});
	}

	candidates.sort((a, b) => {
		if (a.archived !== b.archived) return a.archived ? 1 : -1;
		if (a.done !== b.done) return a.done ? 1 : -1;
		const byTitle = a.title.localeCompare(b.title);
		if (byTitle !== 0) return byTitle;
		return a.fullContext.localeCompare(b.fullContext);
	});

	return candidates;
}

export function buildItemLinkCandidates(data: LinkSearchData): ItemLinkCandidate[] {
	const foldersById = new Map(data.folders.map((f) => [f.id, f]));
	const listsById = new Map(data.lists.map((l) => [l.id, l]));
	const listFoldersById = new Map(data.listFolders.map((lf) => [lf.id, lf]));
	const candidates: ItemLinkCandidate[] = [];

	for (const item of data.items) {
		const title = cleanDisplayTitle(item.name);
		if (!title) continue;
		const list = listsById.get(item.listId);
		const folder = list ? foldersById.get(list.folderId) : undefined;
		const archived = Boolean(
			list && (list.archived || isFolderArchived(foldersById, list.folderId))
		);
		const done = isItemClosed(item, folder);

		const locationSegments: string[] = [];
		if (list) {
			locationSegments.push(...workspaceFolderSegments(foldersById, list.folderId));
			if (list.name?.trim()) locationSegments.push(list.name.trim());
			if (item.listFolderId) {
				locationSegments.push(
					...listFolderPath(listFoldersById, item.listFolderId).map((lf) => lf.name.trim())
				);
			}
		}

		const context = locationSegments.length > 0 ? formatCompactPath(locationSegments) : '';
		const fullContext = locationSegments.join(PATH_SEP);

		candidates.push({
			id: item.id,
			title,
			context,
			fullContext,
			isNote: Boolean(item.note),
			done,
			archived,
			linkLabel: cleanLinkLabel(item.name, item.id),
			searchText: `${item.name} ${fullContext}`.toLowerCase()
		});
	}

	candidates.sort((a, b) => {
		if (a.archived !== b.archived) return a.archived ? 1 : -1;
		if (a.done !== b.done) return a.done ? 1 : -1;
		const byTitle = a.title.localeCompare(b.title);
		if (byTitle !== 0) return byTitle;
		return a.fullContext.localeCompare(b.fullContext);
	});

	return candidates;
}

type SearchableCandidate = {
	title: string;
	fullContext: string;
	searchText: string;
	archived?: boolean;
	done?: boolean;
	kind?: 'page' | 'item-page' | 'list-page';
};

/** Multi-term AND search across title and folder/list/namespace context, ranked by relevance. */
export function filterLinkCandidates<T extends SearchableCandidate>(
	candidates: T[],
	rawQuery: string,
	limit = 60
): FilteredLinkResults<T> {
	const query = rawQuery.trim().toLowerCase();
	if (!query) {
		return { items: candidates.slice(0, limit), total: candidates.length };
	}

	const terms = query.split(/\s+/).filter(Boolean);
	if (terms.length === 0) {
		return { items: candidates.slice(0, limit), total: candidates.length };
	}

	const scored: { item: T; score: number; index: number }[] = [];

	for (let index = 0; index < candidates.length; index++) {
		const item = candidates[index];
		if (!terms.every((term) => item.searchText.includes(term))) continue;

		const titleLower = item.title.toLowerCase();
		const contextLower = item.fullContext.toLowerCase();
		let score = 0;

		if (titleLower === query) score += 120;
		else if (titleLower.startsWith(query)) score += 80;
		else if (titleLower.includes(query)) score += 50;

		for (const term of terms) {
			if (titleLower.includes(term)) {
				score += 25;
				if (titleLower.startsWith(term) || titleLower.includes(` ${term}`)) score += 10;
			} else if (contextLower.includes(term)) {
				score += 10;
			} else {
				score += 5;
			}
		}

		if (item.kind === 'page') score += 2;
		if (item.archived) score -= 15;
		if (item.done) score -= 5;

		scored.push({ item, score, index });
	}

	scored.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return a.index - b.index;
	});

	return {
		items: scored.slice(0, limit).map((s) => s.item),
		total: scored.length
	};
}
