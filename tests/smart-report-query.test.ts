import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Folder, ListFolder, ListMeta } from '../src/lib/data';
import { buildListReportEntries, parseSmartReportQuery, reportListFolders, resolveSmartReportQuery, REPORT_QUERY_EXAMPLE } from '../src/lib/smartReportQuery';

function folder(id: string, name: string, order: number, parentId: string | null = null): Folder {
	return { id, name, order, parentId } as Folder;
}

function list(id: string, folderId: string | null, order: number, name = id): ListMeta {
	return { id, folderId, order, name } as ListMeta;
}

function listFolder(id: string, listId: string, name: string, order: number, parentId: string | null = null): ListFolder {
	return { id, listId, name, order, parentId } as ListFolder;
}

test('the example selects the first three direct lists in saved order and then Trip Stops', () => {
	const log = folder('log', 'Daily Fecund & Cognitive Anchor Log', 0);
	const lists = [list('fourth', 'log', 9), list('first', 'log', -2), list('root', null, 0),
		list('third', 'log', 3), list('second', 'log', 1)];
	const result = resolveSmartReportQuery(parseSmartReportQuery(REPORT_QUERY_EXAMPLE), [log], lists);
	assert.deepEqual(result.messages, []);
	assert.deepEqual(result.sections.map(section => section.kind), ['folder', 'trip']);
	const [selection] = result.sections;
	assert.equal(selection.kind, 'folder');
	assert.deepEqual(selection.lists.map(({ list, todos }) => [list.id, todos]), [['first', 'open'], ['second', 'open'], ['third', 'open']]);
});

test('paths, IDs, positions and scopes select deterministically and deduplicate lists', () => {
	const parent = folder('owner', 'Projects', 2);
	const children = [folder('first', 'Monday', -1, 'owner'), folder('middle', 'Tuesday', 1, 'owner'), folder('last', 'Wednesday', 8, 'owner')];
	const grandchild = folder('nested', 'Monday', 0, 'middle');
	const lists = [list('a', 'first', 1), list('b', 'middle', 0), list('c', 'last', 2), list('d', 'nested', 0), list('root', null, 0)];
	const query = parseSmartReportQuery(`# print order
TOC
FOLDER ID owner / LAST FOLDER | FIRST LIST
ROOT / FOLDER "Projects" / NTH 2 FOLDER | LISTS 1 TO 2 WITH ALL TODOS
FOLDER "Projects" / ALL DESCENDANT FOLDERS | ALL LISTS
LIST ID d WITH COMPLETED TODOS
ROOT | TOP 1 LIST
TRIP STOPS WITHIN 25 KM`);
	assert.equal(query.contents, true);
	const { sections, messages } = resolveSmartReportQuery(query, [parent, ...children, grandchild], lists);
	assert.deepEqual(messages, []);
	assert.deepEqual(sections.map(section => section.kind === 'trip' ? section.radius :
		[section.folder?.id ?? null, section.lists.map(({ list, todos }) => [list.id, todos])]), [
		['last', [['c', 'open']]], ['middle', [['b', 'all']]], ['first', [['a', 'open']]], ['nested', [['d', 'open']]],
		[null, [['root', 'open']]], 25
	]);
});

test('including subfolders keeps the selected folder and applies the list selector at each depth', () => {
	const folders = [folder('projects', 'Projects', 0), folder('second', 'Second child', 5, 'projects'),
		folder('first', 'First child', 1, 'projects'), folder('grandchild', 'Grandchild', 0, 'first'),
		folder('great-grandchild', 'Great-grandchild', 0, 'grandchild'), folder('elsewhere', 'Elsewhere', 3)];
	const lists = folders.flatMap(({ id }) => [list(`${id}-later`, id, 3), list(`${id}-first`, id, 1)]);
	const cases: [string, string[]][] = [
		[' DEPTH 0', ['projects']],
		[' DEPTH 1', ['projects', 'first', 'second']],
		[' DEPTH 2', ['projects', 'first', 'grandchild', 'second']],
		['', ['projects', 'first', 'grandchild', 'great-grandchild', 'second']]
	];
	for (const keyword of ['INCLUDE WORKSPACE FOLDERS', 'INCLUDE WORKSPACE SUBFOLDERS', 'INCLUDE SUBFOLDERS']) {
		for (const [depth, expected] of cases) {
			const query = parseSmartReportQuery(`FOLDER ID projects ${keyword}${depth} | FIRST LIST WITH ALL TODOS`);
			const { sections, messages } = resolveSmartReportQuery(query, folders, lists);
			assert.deepEqual(messages, []);
			assert.deepEqual(sections.map(section => section.kind === 'folder' && [section.folder?.id, section.lists.map(({ list, todos, listFolderDepth }) => [list.id, todos, listFolderDepth])]),
				expected.map(id => [id, [[`${id}-first`, 'all', undefined]]]));
		}
	}
});

test('workspace folder depth and list folder depth are controlled independently', () => {
	const folders = [folder('daily', 'Daily', 0), folder('child', 'Archive', 1, 'daily'), folder('grandchild', 'Deep', 0, 'child')];
	const lists = [list('today', 'daily', 0, 'Today'), list('old-list', 'child', 0, 'Old list'), list('deep-list', 'grandchild', 0, 'Deep list')];
	const listFolders = [
		listFolder('older', 'today', 'Older Stuff', 2, null),
		listFolder('pinned', 'today', 'Pinned', 1, null),
		listFolder('year-2025', 'today', '2025', 0, 'older'),
		listFolder('jan', 'today', 'Jan', 0, 'year-2025'),
		listFolder('other-list-folder', 'old-list', 'Inside old list', 0, null)
	];

	const combined = resolveSmartReportQuery(
		parseSmartReportQuery('FOLDER "Daily" INCLUDE WORKSPACE FOLDERS DEPTH 1 | FIRST 2 LISTS INCLUDE LIST FOLDERS DEPTH 2 WITH ALL TODOS'),
		folders, lists
	);
	assert.deepEqual(combined.messages, []);
	assert.deepEqual(combined.sections.map(section => section.kind === 'folder' && [
		section.folder?.id,
		section.lists.map(({ list, todos, listFolderDepth }) => [
			list.id, todos, listFolderDepth,
			reportListFolders(listFolders, list.id, listFolderDepth).map(({ folder, depth }) => [folder.name, depth])
		])
	]), [
		['daily', [['today', 'all', 2, [['Pinned', 1], ['Older Stuff', 1], ['2025', 2]]]]],
		['child', [['old-list', 'all', 2, [['Inside old list', 1]]]]]
	]);

	// List folders without workspace subfolders, using both keyword forms and standalone LIST statements.
	const listOnlyCases: [string, number | undefined, string[]][] = [
		['FOLDER "Daily" | FIRST LIST', undefined, []],
		['FOLDER "Daily" | FIRST LIST INCLUDE LIST FOLDERS DEPTH 0', 0, []],
		['FOLDER "Daily" | FIRST LIST INCLUDE LIST FOLDERS DEPTH 1', 1, ['Pinned', 'Older Stuff']],
		['FOLDER "Daily" INCLUDE LIST SUBFOLDERS DEPTH 2', 2, ['Pinned', 'Older Stuff', '2025']],
		['LIST "Today" INCLUDE LIST FOLDERS', Infinity, ['Pinned', 'Older Stuff', '2025', 'Jan']]
	];
	for (const [source, expectedDepth, expectedNames] of listOnlyCases) {
		const { sections, messages } = resolveSmartReportQuery(parseSmartReportQuery(source), folders, lists);
		assert.deepEqual(messages, []);
		assert.equal(sections.length, 1);
		assert.equal(sections[0].kind, 'folder');
		assert.equal(sections[0].lists[0].listFolderDepth, expectedDepth);
		assert.deepEqual(
			reportListFolders(listFolders, 'today', sections[0].lists[0].listFolderDepth).map(({ folder }) => folder.name),
			expectedNames
		);
	}

	// Overlapping selections keep the greatest list folder depth.
	const merged = resolveSmartReportQuery(
		parseSmartReportQuery('FOLDER "Daily" | FIRST LIST\nLIST "Today" INCLUDE LIST FOLDERS DEPTH 1\nLIST "Today" INCLUDE LIST FOLDERS DEPTH 3'),
		folders, lists
	);
	assert.deepEqual(merged.messages, []);
	assert.equal(merged.sections[0].kind, 'folder');
	assert.equal(merged.sections[0].lists[0].listFolderDepth, 3);
});

test('list folders are interleaved with items by shared order at each depth', () => {
	const listFolders = [
		listFolder('older', 'today', 'Older Stuff', 1, null),
		listFolder('top-folder', 'today', 'Pinned', -2, null),
		listFolder('y2025', 'today', '2025', 1, 'older'),
		listFolder('jan', 'today', 'Jan', 0, 'y2025'),
		listFolder('other', 'other-list', 'Unrelated', 0, null)
	];
	const byFolder = new Map<string | null, { id: string; order: number; entries: string[] }[]>([
		[null, [
			{ id: 'item-after', order: 2, entries: ['After'] },
			{ id: 'item-first', order: 0, entries: ['First'] },
			{ id: 'item-filtered', order: 1, entries: [] }
		]],
		['older', [
			{ id: 'old-b', order: 2, entries: ['Old B'] },
			{ id: 'old-a', order: 0, entries: ['Old A'] }
		]],
		['y2025', [
			{ id: 'deep-a', order: 1, entries: ['Deep A'] }
		]]
	]);
	const summarize = (nodes: ReturnType<typeof buildListReportEntries<string>>): unknown[] =>
		nodes.map(node => node.kind === 'item' ? node.item : [node.folderName, summarize(node.entries)]);

	assert.deepEqual(summarize(buildListReportEntries(id => byFolder.get(id) ?? [], listFolders, 'today', undefined)), ['First', 'After']);
	assert.deepEqual(summarize(buildListReportEntries(id => byFolder.get(id) ?? [], listFolders, 'today', 0)), ['First', 'After']);
	assert.deepEqual(summarize(buildListReportEntries(id => byFolder.get(id) ?? [], listFolders, 'today', 1)), [
		['Pinned', []],
		'First',
		['Older Stuff', ['Old A', 'Old B']],
		'After'
	]);
	assert.deepEqual(summarize(buildListReportEntries(id => byFolder.get(id) ?? [], listFolders, 'today', 2)), [
		['Pinned', []],
		'First',
		['Older Stuff', ['Old A', ['2025', ['Deep A']], 'Old B']],
		'After'
	]);
	assert.deepEqual(summarize(buildListReportEntries(id => byFolder.get(id) ?? [], listFolders, 'today', Infinity)), [
		['Pinned', []],
		'First',
		['Older Stuff', ['Old A', ['2025', [['Jan', []], 'Deep A']], 'Old B']],
		'After'
	]);
});

test('depth is relative to the selected path, and overlapping selections are only shown once', () => {
	const folders = [folder('parent', 'Project', 0), folder('child', 'Project notes', 0, 'parent'),
		folder('grandchild', 'Journal', 0, 'child'), folder('deep', 'Archive draft', 0, 'grandchild')];
	const lists = folders.map(({ id }) => list(id, id, 0));
	const query = parseSmartReportQuery(`ROOT / FOLDER "Project" / FIRST FOLDER INCLUDE SUBFOLDERS DEPTH 1
FOLDERS MATCHING "Project" INCLUDE SUBFOLDERS DEPTH 1
TRIP STOPS`);
	const { sections, messages } = resolveSmartReportQuery(query, folders, lists);
	assert.deepEqual(messages, []);
	assert.deepEqual(sections.map(section => section.kind === 'folder' ? section.folder?.id : 'trip'), ['child', 'grandchild', 'parent', 'trip']);
});

test('invalid queries identify their line and unavailable selectors leave other sections usable', () => {
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects"\nTRIP STOPS WITHIN 3'), /Line 2: Trip radius/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" | LISTS 5 TO 2'), /end of a range/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" INCLUDE SUBFOLDERS DEPTH -1'), /Line 1: Depth must be a non-negative whole number/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" INCLUDE SUBFOLDERS DEPTH 1.5'), /Depth must be a non-negative whole number/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" | FIRST LIST INCLUDE LIST FOLDERS DEPTH -1'), /Line 1: Depth must be a non-negative whole number/);
	assert.throws(() => parseSmartReportQuery('LIST "Today" INCLUDE SUBFOLDERS'), /Line 1: Use INCLUDE LIST FOLDERS for subfolders inside a list/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" | FIRST LIST INCLUDE WORKSPACE FOLDERS'), /Put INCLUDE WORKSPACE FOLDERS before \|/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" INCLUDE WORKSPACE FOLDERS INCLUDE SUBFOLDERS'), /Specify INCLUDE WORKSPACE FOLDERS once/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" INCLUDE LIST FOLDERS | FIRST LIST INCLUDE LIST FOLDERS'), /Specify INCLUDE LIST FOLDERS once/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects" INCLUDE OTHER'), /Expected WORKSPACE FOLDERS, LIST FOLDERS or SUBFOLDERS/);
	assert.throws(() => parseSmartReportQuery('FOLDER "Projects'), /Line 1: Use double quotes/);
	assert.throws(() => parseSmartReportQuery('TRIP STOPS\nTRIP STOPS'), /Line 2: Include TRIP STOPS once/);
	const { sections, messages } = resolveSmartReportQuery(
		parseSmartReportQuery('FOLDER "Projects"\nFOLDER ID missing\nTRIP STOPS'),
		[folder('one', 'Projects', 0), folder('two', 'projects', 1)], []
	);
	assert.deepEqual(sections.map(section => section.kind), ['trip']);
	assert.match(messages[0], /Line 1: .*ambiguous/);
	assert.match(messages[1], /Line 2: No folders/);
});
