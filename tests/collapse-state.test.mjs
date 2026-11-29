// @ts-nocheck -- Exercise real Yjs data for collapsed tasks and notes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './helpers/app.mjs';

test('collapsing is saved on the item, kept out of undo, and survives a backup round trip', t => {
	const a = createApp();
	t.after(() => a.dispose());
	const list = a.data.createList('Jobs', null, 'plain');
	const parent = a.data.createItem(list, 'Parent', null, null, false, 'bottom');
	a.data.createItem(list, 'Child', null, parent, false, 'bottom');
	const before = a.data.readItems(list).find(item => item.id === parent).updatedAt;
	a.store.getUndoManager().clear();

	a.data.setItemCollapsed(parent, true);
	const folded = a.data.readItems(list).find(item => item.id === parent);
	assert.equal(folded.collapsed, true);
	assert.equal(folded.updatedAt, before);
	assert.equal(a.store.getUndoCount(), 0);

	const backup = a.data.exportBackup();
	a.data.importBackup(a.data.parseBackup(JSON.stringify(backup)), 'replace');
	assert.equal(a.data.readItems(list).find(item => item.id === parent).collapsed, true);

	a.data.setItemCollapsed(parent, false);
	assert.equal('collapsed' in a.data.readItems(list).find(item => item.id === parent), false);
});
