/**
 * CRUD operations and queries for the Mini Wiki stored in Yjs.
 * All pages are stored in the top-level Y.Map('wiki').
 */
import * as Y from 'yjs';
import { extractWikiLinks, slugifyWikiPage } from './dokuwiki';
import { resolveNamespaceLink } from './namespaces';
import { thinRevisions, type WikiRevision } from './revisions';
import { splitWithTags } from '$lib/tags';

export type { WikiRevision } from './revisions';

export interface WikiPage {
	id: string; // slug, e.g. "start"
	title: string;
	content: string;
	createdAt: string;
	updatedAt: string;
	lastSummary?: string;
	isMinor?: boolean;
	revisions?: WikiRevision[];
}

export interface BacklinksResult {
	wikiPages: { id: string; title: string }[];
	items: { id: string; name: string; listId: string; isNote: boolean }[];
}

/** Returns the top-level Y.Map holding all wiki pages. */
export function getWiki(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
	return doc.getMap('wiki');
}

function yMapToWikiPage(m: Y.Map<unknown>): WikiPage {
	let revisions: WikiRevision[] = [];
	const rawRevs = m.get('revisions');
	if (typeof rawRevs === 'string') {
		try {
			revisions = JSON.parse(rawRevs);
		} catch {}
	} else if (Array.isArray(rawRevs)) {
		revisions = rawRevs as WikiRevision[];
	}

	return {
		id: (m.get('id') as string) || 'start',
		title: (m.get('title') as string) || (m.get('id') as string) || 'Untitled',
		content: (m.get('content') as string) || '',
		createdAt: (m.get('createdAt') as string) || new Date().toISOString(),
		updatedAt: (m.get('updatedAt') as string) || new Date().toISOString(),
		lastSummary: (m.get('lastSummary') as string | undefined) ?? '',
		isMinor: (m.get('isMinor') as boolean | undefined) ?? false,
		revisions
	};
}

/**
 * Read all wiki pages from the Y.Doc.
 */
export function readWikiPages(doc: Y.Doc): WikiPage[] {
	try {
		const wikiMap = getWiki(doc);
		const pages: WikiPage[] = [];
		wikiMap.forEach((val) => {
			if (val instanceof Y.Map) {
				pages.push(yMapToWikiPage(val));
			}
		});
		// Sort by title alphabetically
		return pages.sort((a, b) => a.title.localeCompare(b.title));
	} catch {
		return [];
	}
}

/**
 * Read a single wiki page by ID (slug).
 */
export function readWikiPage(doc: Y.Doc, id: string): WikiPage | null {
	try {
		const normalizedId = slugifyWikiPage(id);
		const wikiMap = getWiki(doc);
		const pageMap = wikiMap.get(normalizedId);
		if (pageMap instanceof Y.Map) {
			return yMapToWikiPage(pageMap);
		}
		return null;
	} catch {
		return null;
	}
}

/**
 * Create or save changes to a wiki page.
 * Automatically saves previous version to revisions and applies thinning over time.
 */
export function saveWikiPage(
	doc: Y.Doc,
	id: string,
	data: { title: string; content: string; summary?: string; isMinor?: boolean }
): WikiPage {
	const normalizedId = slugifyWikiPage(id);
	const wikiMap = getWiki(doc);
	const now = new Date().toISOString();

	let pageMap = wikiMap.get(normalizedId);
	let createdAt = now;

	if (!(pageMap instanceof Y.Map)) {
		const newPageMap = new Y.Map<unknown>();
		doc.transact(() => {
			newPageMap.set('id', normalizedId);
			newPageMap.set('createdAt', createdAt);
			wikiMap.set(normalizedId, newPageMap);
		});
		pageMap = newPageMap;
	} else {
		createdAt = (pageMap.get('createdAt') as string) || now;
	}

	const targetMap = pageMap as Y.Map<unknown>;
	const prevContent = (targetMap.get('content') as string) || '';
	const prevTitle = (targetMap.get('title') as string) || normalizedId;
	const prevSummary = (targetMap.get('lastSummary') as string) || '';
	const prevIsMinor = Boolean(targetMap.get('isMinor'));
	const prevUpdatedAt = (targetMap.get('updatedAt') as string) || createdAt;

	let thinnedRevs: WikiRevision[] = [];
	const rawRevs = targetMap.get('revisions');
	if (typeof rawRevs === 'string') {
		try {
			thinnedRevs = JSON.parse(rawRevs);
		} catch {}
	} else if (Array.isArray(rawRevs)) {
		thinnedRevs = [...rawRevs];
	}

	// If page previously had content and was modified, record a snapshot in revisions
	if (prevContent.trim() && (prevContent !== data.content || prevTitle !== data.title.trim())) {
		const newRev: WikiRevision = {
			timestamp: prevUpdatedAt,
			title: prevTitle,
			content: prevContent,
			summary: prevSummary,
			isMinor: prevIsMinor
		};
		thinnedRevs.push(newRev);
		thinnedRevs = thinRevisions(thinnedRevs, new Date(now));
	}

	doc.transact(() => {
		targetMap.set('title', data.title.trim() || normalizedId);
		targetMap.set('content', data.content);
		targetMap.set('updatedAt', now);
		targetMap.set('lastSummary', data.summary?.trim() ?? '');
		targetMap.set('isMinor', Boolean(data.isMinor));
		targetMap.set('revisions', JSON.stringify(thinnedRevs));
	});

	return {
		id: normalizedId,
		title: data.title.trim() || normalizedId,
		content: data.content,
		createdAt,
		updatedAt: now,
		lastSummary: data.summary?.trim() ?? '',
		isMinor: Boolean(data.isMinor),
		revisions: thinnedRevs
	};
}

/**
 * Delete a wiki page by slug.
 */
export function deleteWikiPage(doc: Y.Doc, id: string): boolean {
	const normalizedId = slugifyWikiPage(id);
	const wikiMap = getWiki(doc);
	if (wikiMap.has(normalizedId)) {
		doc.transact(() => {
			wikiMap.delete(normalizedId);
		});
		return true;
	}
	return false;
}

/** Pages that cannot be renamed: the wiki home and pages that belong to a todo, note or list. */
export function isWikiPageRenamable(id: string): boolean {
	const slug = slugifyWikiPage(id);
	return slug !== 'start' && !slug.startsWith('item:') && !slug.startsWith('list:');
}

/**
 * Rewrite one page's wiki links after a rename so each still reaches the page it
 * reached before. Links to the renamed page point at its new id; any other link
 * whose meaning would change (a relative link in a page that moved namespace, or
 * a bare link that a new page id would now capture) becomes absolute.
 */
export function rewriteWikiLinksForRename(
	content: string,
	slugBefore: string,
	slugAfter: string,
	existsBefore: (slug: string) => boolean,
	existsAfter: (slug: string) => boolean,
	oldId: string,
	newId: string
): string {
	return content.replace(/\[\[([^\]]+)\]\]/g, (raw) => {
		const link = extractWikiLinks(raw, slugBefore, existsBefore)[0];
		if (!link || link.type !== 'wiki') return raw;
		const target = link.target === oldId ? newId : link.target;
		const inside = raw.slice(2, -2).trim();
		const pipe = inside.indexOf('|');
		const rawTarget = (pipe === -1 ? inside : inside.slice(0, pipe)).trim();
		if (resolveNamespaceLink(rawTarget, slugAfter, existsAfter) === target) return raw;
		return `[[:${target}${link.label !== undefined ? `|${link.label}` : ''}]]`;
	});
}

/** Replace [[wiki:old]] references in a todo or note name, keeping any label. */
export function rewriteItemWikiRefs(name: string, oldId: string, newId: string): string {
	return name.replace(/\[\[wiki:([^\]|]+)(\|[^\]]*)?\]\]/g, (raw, target: string, label?: string) =>
		slugifyWikiPage(target) === oldId ? `[[wiki:${newId}${label ?? ''}]]` : raw);
}

/**
 * Rename (and possibly move to another namespace) a wiki page in one undoable
 * transaction, keeping its history and updating links in other pages and items.
 * `items` are the current todos and notes; `renameItem` saves a changed item name.
 */
export function renameWikiPage(
	doc: Y.Doc,
	oldId: string,
	newIdInput: string,
	newTitle: string,
	items: { id: string; name: string }[],
	renameItem: (id: string, name: string) => void
): { id: string; pages: number; items: number } {
	const oldSlug = slugifyWikiPage(oldId);
	const newSlug = slugifyWikiPage(newIdInput);
	const wikiMap = getWiki(doc);
	const source = wikiMap.get(oldSlug);
	if (!(source instanceof Y.Map)) throw new Error('This page no longer exists.');
	if (!isWikiPageRenamable(oldSlug)) throw new Error('This page cannot be renamed.');
	if (!isWikiPageRenamable(newSlug)) throw new Error('Choose a different page name.');
	if (newSlug !== oldSlug && wikiMap.has(newSlug)) throw new Error(`A page called "${newSlug}" already exists.`);

	const before = new Set(readWikiPages(doc).map((page) => page.id));
	const after = new Set(before);
	after.delete(oldSlug);
	after.add(newSlug);
	const existsBefore = (slug: string) => before.has(slug);
	const existsAfter = (slug: string) => after.has(slug);
	let pageCount = 0;
	let itemCount = 0;

	doc.transact(() => {
		if (newSlug !== oldSlug) {
			const moved = new Y.Map<unknown>();
			source.forEach((value, key) => moved.set(key, value));
			moved.set('id', newSlug);
			wikiMap.delete(oldSlug);
			wikiMap.set(newSlug, moved);

			for (const slug of before) {
				const page = wikiMap.get(slug === oldSlug ? newSlug : slug);
				if (!(page instanceof Y.Map)) continue;
				const content = (page.get('content') as string) || '';
				const rewritten = rewriteWikiLinksForRename(content, slug, slug === oldSlug ? newSlug : slug, existsBefore, existsAfter, oldSlug, newSlug);
				if (rewritten !== content) {
					page.set('content', rewritten);
					if (slug !== oldSlug) pageCount++;
				}
			}
			for (const item of items) {
				const name = rewriteItemWikiRefs(item.name, oldSlug, newSlug);
				if (name !== item.name) {
					renameItem(item.id, name);
					itemCount++;
				}
			}
		}
		const page = readWikiPage(doc, newSlug)!;
		const title = newTitle.trim() || page.title;
		if (title !== page.title) saveWikiPage(doc, newSlug, { title, content: page.content, summary: `Renamed from ${page.title}` });
	});
	return { id: newSlug, pages: pageCount, items: itemCount };
}

/**
 * Find backlinks pointing to targetSlug from other wiki pages and items/notes.
 */
export function findWikiBacklinks(doc: Y.Doc, targetSlug: string): BacklinksResult {
	const normalizedTarget = slugifyWikiPage(targetSlug);
	const result: BacklinksResult = { wikiPages: [], items: [] };

	try {
		// 1. Backlinks from other wiki pages
		const allPages = readWikiPages(doc);
		const allSlugs = new Set(allPages.map((p) => p.id));
		for (const page of allPages) {
			if (page.id === normalizedTarget) continue;
			const links = extractWikiLinks(page.content, page.id, (s) => allSlugs.has(s));
			if (links.some((l) => l.type === 'wiki' && l.target === normalizedTarget)) {
				result.wikiPages.push({ id: page.id, title: page.title });
			}
		}

		// 2. Backlinks from todos and subnotes
		const itemsArray = doc.getArray<Y.Map<unknown>>('items');
		itemsArray.forEach((itemMap) => {
			const name = (itemMap.get('name') as string) || '';
			const parts = splitWithTags(name);
			const hasWikiRef = parts.some((p) => p.type === 'wiki-ref' && slugifyWikiPage(p.value) === normalizedTarget);
			if (hasWikiRef) {
				result.items.push({
					id: itemMap.get('id') as string,
					name,
					listId: itemMap.get('listId') as string,
					isNote: Boolean(itemMap.get('isNote'))
				});
			}
		});
	} catch {
		// Ignore errors during history / teardown
	}

	return result;
}
