// @ts-nocheck -- Exercise real Yjs data for synced saved searches.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, merge } from './helpers/app.mjs';

const search = (id, extra = {}) => ({ id, name: `S${id}`, query: '#a #b', mode: 'or', uncheckedOnly: false, includeUnfinishedListItems: false, excludeLists: false, grouping: 'set', ...extra });

function app(t) {
	const fixture = createApp();
	t.after(() => fixture.dispose());
	return fixture;
}

test('saved searches are stored in the document, ordered, editable and out of undo', t => {
	const a = app(t);
	a.store.getUndoManager().clear();
	a.data.saveSavedSearch(search('1'));
	a.data.saveSavedSearch(search('2', { name: 'Second' }));
	a.data.saveSavedSearch(search('1', { name: 'First edited' }));
	assert.deepEqual(a.data.readSavedSearches().map(s => s.name), ['First edited', 'Second']);
	a.data.deleteSavedSearch('2');
	assert.deepEqual(a.data.readSavedSearches().map(s => s.id), ['1']);
	assert.equal(a.store.getUndoCount(), 0);
	assert.throws(() => a.data.saveSavedSearch({ ...search('3'), query: ' ' }), /Invalid saved search/);
});

test('migrating browser copies skips ones the account already has; identical searches show once', t => {
	const a = app(t);
	a.data.saveSavedSearch(search('1'));
	assert.equal(a.data.mergeSavedSearches([search('1'), search('9', { name: 'S1' }), search('10', { name: 'New' })]), 1, 'same id and identical content are skipped');
	assert.deepEqual(a.data.readSavedSearches().map(s => s.name), ['S1', 'New']);
});

test('saved searches survive a backup round trip and replace restores clear old ones', t => {
	const a = app(t);
	a.data.saveSavedSearch(search('1'));
	const backup = a.data.parseBackup(JSON.stringify(a.data.exportBackup()));
	assert.equal(backup.savedSearches.length, 1);
	a.data.deleteSavedSearch('1');
	a.data.saveSavedSearch(search('2', { name: 'Later' }));
	a.data.importBackup(backup, 'replace');
	assert.deepEqual(a.data.readSavedSearches().map(s => s.id), ['1']);
	assert.throws(() => a.data.parseBackup(JSON.stringify({ ...backup, savedSearches: [{ id: 'x' }] })), /Invalid saved searches/);
});
