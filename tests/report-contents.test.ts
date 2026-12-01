import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReportContents, reportAnchor } from '../src/lib/reportContents';

test('report contents nest visible subfolders and index root items under their lists', () => {
	const contents = buildReportContents([
		{ folderId: 'child-a', folderName: 'Kitchen', parentId: 'parent', lists: [] },
		{ folderId: 'parent', folderName: 'Projects', parentId: null, lists: [
			{ listId: 'shared', listName: 'Planning', items: [{ id: 'shared', name: 'Review plans' }] }
		] },
		{ folderId: 'child-b', folderName: 'Kitchen', parentId: 'parent', lists: [] },
		{ folderId: 'orphan', folderName: 'Personal', parentId: 'outside-report', lists: [] }
	], name => name);
	assert.deepEqual(contents.map(entry => entry.label), ['Projects', 'Personal']);
	assert.deepEqual(contents.map(entry => entry.kind), ['folder', 'folder']);
	assert.deepEqual(contents[0].children.map(entry => entry.id), ['report-list-shared', 'report-folder-child-a', 'report-folder-child-b']);
	assert.deepEqual(contents[0].children.map(entry => entry.kind), ['list', 'folder', 'folder']);
	assert.deepEqual(contents[0].children[0].children, [{ kind: 'item', id: 'report-item-shared', label: 'Review plans', children: [] }]);
});

test('report anchor IDs distinguish entry types and are safe for HTML attributes and fragments', () => {
	const id = 'planning #%"&☃';
	const anchor = reportAnchor('item', id);
	assert.match(anchor, /^[a-zA-Z0-9_~-]+$/);
	assert.notEqual(anchor, reportAnchor('list', id));
	assert.notEqual(reportAnchor('item', ' '), reportAnchor('item', '~20~'));
});
