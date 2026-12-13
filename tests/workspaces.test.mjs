import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Y, merge } from './helpers/app.mjs';
import { readDirectory, saveEntry, setDeleted, canMove } from '../src/lib/workspaces.ts';
import { authorizedDocName } from '../server/auth-websocket.ts';
import { decodeSyncMessage, encodeSyncMessage } from '../src/lib/syncProtocol.ts';
import { roomName } from '../src/lib/workspaceId.ts';

test('directory references survive concurrent moves and renames, deletion and restoration', () => {
	const a = new Y.Doc(), b = new Y.Doc();
	const first = saveEntry(a, 'folder', 'Personal', '');
	const second = saveEntry(a, 'folder', 'Travel', '');
	const id = saveEntry(a, 'workspace', 'Kyoto', first);
	merge(a,b);
	saveEntry(a, 'workspace', 'Japan', first, id);
	saveEntry(b, 'workspace', 'Kyoto', second, id);
	saveEntry(a, 'folder', 'Personal', second, first);
	saveEntry(b, 'folder', 'Travel', first, second);
	merge(a,b);
	const entries = readDirectory(a);
	assert.deepEqual(entries, readDirectory(b));
	assert.equal(entries.find(e => e.id === id).name, 'Japan');
	assert.equal(entries.find(e => e.id === id).parent, second);
	assert.equal(entries.filter(e => e.kind === 'folder' && !e.parent).length, 1);
	assert.equal(canMove(entries, first, first), false);
	assert.throws(() => setDeleted(a, 'default', true));
	assert.throws(() => setDeleted(a, second, true));
	setDeleted(a, id, true);
	merge(a,b);
	assert.equal(readDirectory(b).find(e => e.id === id).deleted, true);
	setDeleted(b, id, false);
	merge(a,b);
	assert.deepEqual(readDirectory(a), entries);
	a.destroy(); b.destroy();
});

test('workspace addresses are account scoped and default retains its original protocol', () => {
	const id = crypto.randomUUID();
	assert.equal(roomName('alice'), 'pnl-alice');
	for (const workspace of ['directory', id]) {
		const name = 'yjs/' + roomName('alice', workspace);
		assert.equal(authorizedDocName('/' + name, 'alice'), name);
		assert.equal(authorizedDocName('/' + name, 'bob'), null);
	}
	for (const bad of ['default', '../bob', 'directory:fake', id + '/extra', '']) {
		assert.equal(authorizedDocName('/yjs/pnl-alice:' + bad, 'alice'), null);
		assert.throws(() => decodeSyncMessage(encodeSyncMessage('alice', new Uint8Array(), undefined, bad === 'default' ? 'default:' : bad)));
	}
	const legacy = encodeSyncMessage('a', new Uint8Array([0]));
	assert.deepEqual([...legacy], [1, 97, 1, 0, 0]);
	assert.equal(decodeSyncMessage(legacy).workspace, 'default');
});
