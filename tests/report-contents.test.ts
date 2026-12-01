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
	assert.notEqual(anchor, reportAnchor('list-folder', id));
	assert.notEqual(reportAnchor('item', ' '), reportAnchor('item', '~20~'));
});

test('report contents index nested list folders under their owning list', () => {
	const contents = buildReportContents([
		{
			folderId: 'daily', folderName: 'Daily', parentId: null, lists: [
				{
					listId: 'log', listName: 'Today',
					items: [{ id: 'root-item', name: 'Top task' }],
					folders: [
						{ folderId: 'older', folderName: 'Older Stuff', parentId: null, items: [{ id: 'old-item', name: 'Follow up' }] },
						{ folderId: 'y2025', folderName: '2025', parentId: 'older', items: [{ id: 'deep-item', name: 'Archive item' }] }
					]
				}
			]
		}
	], name => name);
	const listEntry = contents[0].children[0];
	assert.equal(listEntry.kind, 'list');
	assert.deepEqual(listEntry.children.map(entry => [entry.kind, entry.id, entry.label]), [
		['item', 'report-item-root-item', 'Top task'],
		['folder', 'report-list-folder-older', 'Older Stuff']
	]);
	const olderEntry = listEntry.children[1];
	assert.deepEqual(olderEntry.children.map(entry => [entry.kind, entry.id, entry.label]), [
		['item', 'report-item-old-item', 'Follow up'],
		['folder', 'report-list-folder-y2025', '2025']
	]);
	assert.deepEqual(olderEntry.children[1].children, [
		{ kind: 'item', id: 'report-item-deep-item', label: 'Archive item', children: [] }
	]);
});

test('report contents preserve interleaved order of items and list folders', () => {
	const contents = buildReportContents([
		{
			folderId: 'daily', folderName: 'Daily', parentId: null, lists: [
				{
					listId: 'log', listName: 'Today',
					entries: [
						{ kind: 'item', item: { id: 'first', name: 'First task' } },
						{
							kind: 'folder', folderId: 'older', folderName: 'Older Stuff', entries: [
								{ kind: 'item', item: { id: 'old-1', name: 'Old 1' } },
								{ kind: 'folder', folderId: 'y2025', folderName: '2025', entries: [{ kind: 'item', item: { id: 'deep', name: 'Deep' } }] },
								{ kind: 'item', item: { id: 'old-2', name: 'Old 2' } }
							]
						},
						{ kind: 'item', item: { id: 'last', name: 'Last task' } }
					]
				}
			]
		}
	], name => name);
	const listEntry = contents[0].children[0];
	assert.deepEqual(listEntry.children.map(entry => [entry.kind, entry.label]), [
		['item', 'First task'],
		['folder', 'Older Stuff'],
		['item', 'Last task']
	]);
	assert.deepEqual(listEntry.children[1].children.map(entry => [entry.kind, entry.label]), [
		['item', 'Old 1'],
		['folder', '2025'],
		['item', 'Old 2']
	]);
});
