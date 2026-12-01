import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Folder, ListMeta } from '../src/lib/data';
import { parseSmartReportQuery, resolveSmartReportQuery, REPORT_QUERY_EXAMPLE } from '../src/lib/smartReportQuery';

function folder(id: string, name: string, order: number, parentId: string | null = null): Folder {
	return { id, name, order, parentId } as Folder;
}

function list(id: string, folderId: string | null, order: number, name = id): ListMeta {
	return { id, folderId, order, name } as ListMeta;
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
	for (const [depth, expected] of cases) {
		const query = parseSmartReportQuery(`FOLDER ID projects INCLUDE SUBFOLDERS${depth} | FIRST LIST WITH ALL TODOS`);
		const { sections, messages } = resolveSmartReportQuery(query, folders, lists);
		assert.deepEqual(messages, []);
		assert.deepEqual(sections.map(section => section.kind === 'folder' && [section.folder?.id, section.lists.map(({ list, todos }) => [list.id, todos])]),
			expected.map(id => [id, [[`${id}-first`, 'all']]]));
	}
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
