import test from 'node:test';
import assert from 'node:assert/strict';
import {
	buildWikiLinkCandidates,
	buildItemLinkCandidates,
	buildListLinkCandidates,
	filterLinkCandidates,
	formatCompactPath,
	type LinkSearchData
} from '../src/lib/wiki/linkSearch.ts';
import { extractWikiLinks, renderDokuWiki } from '../src/lib/wiki/dokuwiki.ts';
import type { Folder, Item, ListFolder, ListMeta } from '../src/lib/data.ts';
import type { WikiPage } from '../src/lib/wiki/data.ts';

function makeFolder(overrides: Partial<Folder> & Pick<Folder, 'id' | 'name'>): Folder {
	return {
		color: '#6366f1',
		parentId: null,
		order: 0,
		done: false,
		favourite: false,
		archived: false,
		archivedPrevId: null,
		archivedNextId: null,
		createdAt: null,
		updatedAt: null,
		foldersFirst: true,
		localNav: false,
		...overrides
	};
}

function makeList(overrides: Partial<ListMeta> & Pick<ListMeta, 'id' | 'name' | 'folderId'>): ListMeta {
	return {
		color: '#6366f1',
		type: 'plain',
		order: 0,
		done: false,
		favourite: false,
		archived: false,
		archivedPrevId: null,
		archivedNextId: null,
		createdAt: null,
		updatedAt: null,
		filterView: 'all',
		...overrides
	};
}

function makeListFolder(
	overrides: Partial<ListFolder> & Pick<ListFolder, 'id' | 'listId' | 'name'>
): ListFolder {
	return {
		parentId: null,
		order: 0,
		filterView: 'all',
		createdAt: null,
		updatedAt: null,
		...overrides
	};
}

function makeItem(overrides: Partial<Item> & Pick<Item, 'id' | 'listId' | 'name'>): Item {
	return {
		listFolderId: null,
		price: null,
		qty: null,
		checked: false,
		order: 0,
		heading: false,
		parentId: null,
		note: false,
		pinned: false,
		createdAt: null,
		updatedAt: null,
		checks: {},
		...overrides
	};
}

function makePage(overrides: Partial<WikiPage> & Pick<WikiPage, 'id' | 'title'>): WikiPage {
	return {
		content: '',
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		...overrides
	};
}

function sampleData(): LinkSearchData {
	const folders: Folder[] = [
		makeFolder({ id: 'f-personal', name: 'Personal' }),
		makeFolder({ id: 'f-home', name: 'Home', parentId: 'f-personal' }),
		makeFolder({ id: 'f-old', name: 'Old Projects', archived: true })
	];
	const lists: ListMeta[] = [
		makeList({ id: 'l-maint-12345678', name: 'Maintenance', folderId: 'f-home' }),
		makeList({ id: 'l-divider', name: '---', folderId: 'f-home', type: 'divider' }),
		makeList({ id: 'l-archive', name: 'Archived Jobs', folderId: 'f-old' })
	];
	const listFolders: ListFolder[] = [
		makeListFolder({ id: 'lf-plumb', listId: 'l-maint-12345678', name: 'Plumbing' })
	];
	const items: Item[] = [
		makeItem({
			id: 'i-tap-12345678',
			listId: 'l-maint-12345678',
			listFolderId: 'lf-plumb',
			name: 'Fix kitchen tap #home'
		}),
		makeItem({
			id: 'i-note-12345678',
			listId: 'l-maint-12345678',
			name: 'Valve shutoff notes\nUnder the sink near the left wall',
			note: true
		}),
		makeItem({
			id: 'i-done-12345678',
			listId: 'l-maint-12345678',
			name: 'Fix kitchen sink',
			checked: true
		}),
		makeItem({
			id: 'i-old-12345678',
			listId: 'l-archive',
			name: 'Fix kitchen tile'
		})
	];
	const pages: WikiPage[] = [
		makePage({ id: 'start', title: 'Start Page' }),
		makePage({ id: 'projects:home:wiring', title: 'Wiring Diagram' }),
		makePage({ id: 'item:i-tap-12345678', title: 'item:i-tap-12345678' }),
		makePage({ id: 'item:i-note-12345678', title: 'Shutoff Guide' }),
		makePage({ id: 'list:l-maint-12345678', title: 'list:l-maint-12345678' }),
		makePage({ id: 'item:missing-uuid-9999', title: 'item:missing-uuid-9999' })
	];
	return { pages, folders, lists, listFolders, items, currentPageId: 'start' };
}

test('wiki candidates replace internal entity codes with human-readable titles and folder/list context', () => {
	const candidates = buildWikiLinkCandidates(sampleData());

	// Current page ("start") is excluded
	assert.equal(candidates.some((c) => c.id === 'start'), false);

	// Standalone pages appear before entity wiki pages
	assert.equal(candidates[0].id, 'projects:home:wiring');
	assert.equal(candidates[0].title, 'Wiring Diagram');
	assert.equal(candidates[0].context, 'projects › home');

	// List wiki page with raw slug title falls back to human list name & folder path (no UUIDs)
	const listPage = candidates.find((c) => c.id === 'list:l-maint-12345678')!;
	assert.equal(listPage.title, 'Maintenance');
	assert.equal(listPage.context, 'List wiki · Personal › Home');
	assert.equal(listPage.title.includes('l-maint-12345678'), false);
	assert.equal(listPage.context.includes('l-maint-12345678'), false);

	// Todo wiki page with raw slug title resolves todo name & full folder/list/subfolder path
	const tapPage = candidates.find((c) => c.id === 'item:i-tap-12345678')!;
	assert.equal(tapPage.title, 'Fix kitchen tap #home');
	assert.equal(tapPage.linkLabel, 'Fix kitchen tap');
	assert.equal(tapPage.context, 'Todo wiki · Personal › Home › Maintenance › Plumbing');
	assert.equal(tapPage.context.includes('i-tap-12345678'), false);

	// Note wiki page keeps custom title and labels itself as a Note wiki with folder/list context
	const notePage = candidates.find((c) => c.id === 'item:i-note-12345678')!;
	assert.equal(notePage.title, 'Shutoff Guide');
	assert.equal(notePage.context, 'Note wiki · Personal › Home › Maintenance');

	// Missing entity does not leak raw UUID
	const missingPage = candidates.find((c) => c.id === 'item:missing-uuid-9999')!;
	assert.equal(missingPage.title, 'Removed todo');
	assert.equal(missingPage.context, 'Todo wiki · item removed');
	assert.equal(missingPage.title.includes('missing-uuid-9999'), false);
});

test('entity wiki page links resolve as wiki pages (not raw entity links) from any namespace', () => {
	const data = { ...sampleData(), currentPageId: 'projects:home:wiring' };
	const candidates = buildWikiLinkCandidates(data);
	const tapPage = candidates.find((c) => c.id === 'item:i-tap-12345678')!;
	const listPage = candidates.find((c) => c.id === 'list:l-maint-12345678')!;
	const startPage = candidates.find((c) => c.id === 'start')!;

	assert.equal(tapPage.linkTarget, 'wiki::item:i-tap-12345678');
	assert.equal(listPage.linkTarget, 'wiki::list:l-maint-12345678');
	assert.equal(startPage.linkTarget, ':start');

	const markup = `See [[${tapPage.linkTarget}|${tapPage.linkLabel}]] and [[${listPage.linkTarget}|${listPage.linkLabel}]] and [[${startPage.linkTarget}|${startPage.linkLabel}]].`;
	const links = extractWikiLinks(markup, 'projects:home:wiring');
	assert.deepEqual(
		links.map((l) => ({ type: l.type, target: l.target, label: l.label })),
		[
			{ type: 'wiki', target: 'item:i-tap-12345678', label: 'Fix kitchen tap' },
			{ type: 'wiki', target: 'list:l-maint-12345678', label: 'Maintenance' },
			{ type: 'wiki', target: 'start', label: 'Start Page' }
		]
	);

	const html = renderDokuWiki(markup, { currentSlug: 'projects:home:wiring' });
	assert.ok(html.includes('data-wiki-page="item:i-tap-12345678"'));
	assert.ok(html.includes('data-wiki-page="list:l-maint-12345678"'));
	assert.ok(html.includes('data-wiki-page="start"'));
});

test('item candidates include folder, list and subfolder context and support multi-term folder+name search', () => {
	const items = buildItemLinkCandidates(sampleData());

	const tap = items.find((i) => i.id === 'i-tap-12345678')!;
	assert.equal(tap.isNote, false);
	assert.equal(tap.context, 'Personal › Home › Maintenance › Plumbing');
	assert.equal(tap.linkLabel, 'Fix kitchen tap');

	const note = items.find((i) => i.id === 'i-note-12345678')!;
	assert.equal(note.isNote, true);
	assert.equal(note.title, 'Valve shutoff notes');
	assert.equal(note.context, 'Personal › Home › Maintenance');

	// Multi-term search matching folder + item name
	const filtered = filterLinkCandidates(items, 'home plumbing tap');
	assert.equal(filtered.total, 1);
	assert.equal(filtered.items[0].id, 'i-tap-12345678');

	// Open active items rank ahead of completed and archived items on equal text match
	const kitchenMatches = filterLinkCandidates(items, 'fix kitchen');
	assert.deepEqual(
		kitchenMatches.items.map((i) => i.id),
		['i-tap-12345678', 'i-done-12345678', 'i-old-12345678']
	);
});

test('list candidates include folder path, skip dividers, and match folder search terms', () => {
	const lists = buildListLinkCandidates(sampleData());

	assert.equal(lists.some((l) => l.id === 'l-divider'), false);
	assert.equal(lists[0].id, 'l-maint-12345678');
	assert.equal(lists[0].context, 'Personal › Home');
	assert.equal(lists[1].id, 'l-archive');
	assert.equal(lists[1].context, 'Old Projects');
	assert.equal(lists[1].archived, true);

	const byFolder = filterLinkCandidates(lists, 'personal home');
	assert.equal(byFolder.total, 1);
	assert.equal(byFolder.items[0].id, 'l-maint-12345678');
});

test('formatCompactPath preserves root folder and closest segments when deeply nested', () => {
	assert.equal(formatCompactPath(['A', 'B', 'C', 'D']), 'A › B › C › D');
	assert.equal(formatCompactPath(['Root', 'Area', 'Subarea', 'My List', 'Subfolder']), 'Root › … › My List › Subfolder');
});
