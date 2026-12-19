import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { LocalPersistence } from '../src/lib/localPersistence.ts';
import { compactCache } from '../src/lib/localCache.ts';

async function fixture() {
	const doc = new Y.Doc({ gc: false });
	const name = 'test-offline-' + crypto.randomUUID();
	const local = new LocalPersistence(name, doc);
	await local.whenSynced;
	return { doc, local, name };
}

test('existing y-indexeddb data and history survive offline editing and reload with either provider', async () => {
	const name = 'test-legacy-' + crypto.randomUUID();
	const original = new Y.Doc({ gc: false });
	const legacy = new IndexeddbPersistence(name, original);
	await legacy.whenSynced;
	original.getText('note').insert(0, 'Before travel');
	const snapshot = Y.snapshot(original);
	// Closing the connection waits for its already queued transactions.
	await legacy.destroy();
	const doc = new Y.Doc({ gc: false });
	const local = new LocalPersistence(name, doc);
	await local.whenSynced;
	assert.equal(doc.getText('note').toString(), 'Before travel');
	doc.getText('note').insert(doc.getText('note').length, ' — edited offline');
	await local.flush();
	await compactCache(local.db!);
	await local.destroy();
	const restored = new Y.Doc({ gc: false });
	const oldReader = new IndexeddbPersistence(name, restored);
	try {
		await oldReader.whenSynced;
		assert.equal(restored.getText('note').toString(), 'Before travel — edited offline');
		const historical = Y.createDocFromSnapshot(restored, snapshot);
		assert.equal(historical.getText('note').toString(), 'Before travel');
		historical.destroy();
	} finally { await oldReader.destroy(); restored.destroy(); doc.destroy(); original.destroy(); }
});

test('edits before restoration finishes are committed and survive closing immediately', async () => {
	const doc = new Y.Doc({ gc: false });
	const name = 'test-early-' + crypto.randomUUID();
	const local = new LocalPersistence(name, doc);
	doc.getMap('items').set('early', 'offline');
	await local.destroy(); doc.destroy();
	const next = new Y.Doc({ gc: false });
	const restored = new LocalPersistence(name, next);
	try {
		await restored.whenSynced;
		assert.equal(next.getMap('items').get('early'), 'offline');
	} finally { await restored.destroy(); next.destroy(); }
});

test('delete-only changes remain pending after restart and keep the last confirmed sync time', async () => {
	const { doc, local, name } = await fixture();
	doc.getMap('items').set('item', 'delete later');
	await local.flush();
	assert.equal(await local.markSynced(123456, local.currentRevision), true);
	await local.destroy(); doc.destroy();
	const next = new Y.Doc({ gc: false });
	const reloaded = new LocalPersistence(name, next);
	await reloaded.whenSynced;
	assert.equal(reloaded.pendingSync, false);
	const vector = Y.encodeStateVector(next);
	next.getMap('items').delete('item');
	assert.deepEqual(Y.encodeStateVector(next), vector, 'state vectors alone cannot identify deletions');
	await reloaded.destroy(); next.destroy();
	const final = new Y.Doc({ gc: false });
	const finalLocal = new LocalPersistence(name, final);
	try {
		await finalLocal.whenSynced;
		assert.equal(final.getMap('items').has('item'), false);
		assert.equal(finalLocal.pendingSync, true);
		assert.equal(finalLocal.lastSyncAt, 123456);
	} finally { await finalLocal.destroy(); final.destroy(); }
});

test('a failed write reports an error, retains its update, and can be retried', async t => {
	const { doc, local, name } = await fixture();
	const errors: unknown[] = [];
	local.on('error', (error: unknown) => errors.push(error));
	let saves = 0;
	local.on('saved', () => saves++);
	const mock = t.mock.method(IDBObjectStore.prototype, 'add', () => { throw new DOMException('Disk full', 'QuotaExceededError'); });
	doc.getMap('items').set('unsaved', 'keep in memory');
	await assert.rejects(local.flush(), /Disk full/);
	assert.equal(saves, 0);
	assert.ok(errors.length);
	mock.mock.restore();
	await local.flush();
	assert.ok(saves > 0);
	await local.destroy(); doc.destroy();
	const restoredDoc = new Y.Doc();
	const restored = new LocalPersistence(name, restoredDoc);
	try {
		await restored.whenSynced;
		assert.equal(restoredDoc.getMap('items').get('unsaved'), 'keep in memory');
	} finally { await restored.destroy(); restoredDoc.destroy(); }
});

test('sync confirmation cannot clear another tab’s unseen edits', async () => {
	const { doc, local, name } = await fixture();
	const peerDoc = new Y.Doc({ gc: false });
	const peer = new LocalPersistence(name, peerDoc);
	await peer.whenSynced;
	await local.refresh();
	const beforeUpload = local.currentRevision;
	peerDoc.getMap('items').set('other-tab', 'not uploaded yet');
	await peer.flush();
	assert.equal(await local.markSynced(100, beforeUpload), false);
	await local.refresh();
	assert.equal(doc.getMap('items').get('other-tab'), 'not uploaded yet');
	assert.equal(await local.markSynced(200, local.currentRevision), true);
	await Promise.all([local.destroy(), peer.destroy()]); doc.destroy(); peerDoc.destroy();
});

test('an edit during an exchange cannot be acknowledged by its earlier revision', async () => {
	const { doc, local } = await fixture();
	const revision = local.currentRevision;
	doc.getMap('items').set('newer', 'not sent yet');
	try {
		assert.equal(await local.markSynced(100, revision), false);
		assert.equal(local.pendingSync, true);
		assert.equal(local.lastSyncAt, null);
	} finally { await local.destroy(); doc.destroy(); }
});

test('writes by an older client invalidate its cached confirmation even without new metadata', async () => {
	const { doc, local, name } = await fixture();
	doc.getMap('items').set('initial', 'confirmed');
	await local.flush();
	assert.equal(await local.markSynced(123, local.currentRevision), true);
	await local.destroy(); doc.destroy();
	const oldDoc = new Y.Doc({ gc: false });
	const old = new IndexeddbPersistence(name, oldDoc);
	await old.whenSynced;
	oldDoc.getMap('items').set('older-client', 'not confirmed');
	await old.destroy(); oldDoc.destroy();
	const nextDoc = new Y.Doc({ gc: false });
	const next = new LocalPersistence(name, nextDoc);
	try {
		await next.whenSynced;
		assert.equal(nextDoc.getMap('items').get('older-client'), 'not confirmed');
		assert.equal(next.lastSyncAt, 123);
		assert.equal(next.pendingSync, true);
	} finally { await next.destroy(); nextDoc.destroy(); }
});

test('a stalled indexedDB.open automatically retries, recovers data, and closes any late handle', async () => {
	const { doc, local, name } = await fixture();
	doc.getMap('items').set('saved', 'before-hang');
	await local.flush();
	await local.destroy();
	doc.destroy();

	const realOpen = indexedDB.open.bind(indexedDB);
	let attempts = 0;
	let lateOpenSuccess: (() => void) | undefined;
	let lateHandleClosed = false;
	indexedDB.open = ((dbName: string, version?: number) => {
		attempts++;
		if (attempts === 1) {
			const fakeRequest = {
				result: { close() { lateHandleClosed = true; } } as unknown as IDBDatabase
			} as IDBOpenDBRequest;
			lateOpenSuccess = () => fakeRequest.onsuccess?.call(fakeRequest, new Event('success'));
			return fakeRequest;
		}
		return realOpen(dbName, version);
	}) as typeof indexedDB.open;

	const reloadedDoc = new Y.Doc({ gc: false });
	let reloaded: LocalPersistence | null = null;
	try {
		reloaded = new LocalPersistence(name, reloadedDoc, { openTimeoutMs: 25, readTimeoutMs: 200, startupRetries: 1 });
		await reloaded.whenSynced;
		assert.equal(attempts, 2);
		assert.equal(reloadedDoc.getMap('items').get('saved'), 'before-hang');
		// If WebKit eventually fires onsuccess for the abandoned first open, it must close immediately.
		const triggerLate = lateOpenSuccess as (() => void) | undefined;
		triggerLate?.();
		assert.equal(lateHandleClosed, true);
	} finally {
		indexedDB.open = realOpen;
		await reloaded?.destroy();
		reloadedDoc.destroy();
	}
});

test('a permanently stalled indexedDB.open reports an error instead of hanging indefinitely', async () => {
	const realOpen = indexedDB.open.bind(indexedDB);
	let attempts = 0;
	indexedDB.open = (() => {
		attempts++;
		return {} as IDBOpenDBRequest;
	}) as typeof indexedDB.open;

	const doc = new Y.Doc({ gc: false });
	const errors: unknown[] = [];
	const local = new LocalPersistence('test-perm-hang-' + crypto.randomUUID(), doc, {
		openTimeoutMs: 20, readTimeoutMs: 50, startupRetries: 1
	});
	local.on('error', (error: unknown) => errors.push(error));
	try {
		await assert.rejects(local.whenSynced, /did not respond/i);
		assert.equal(attempts, 2);
		assert.equal(local.synced, false);
		assert.ok(errors.length >= 1);
		// Destroying a failed/unloaded persistence with no pending edits must not hang.
		await local.destroy();
	} finally {
		indexedDB.open = realOpen;
		doc.destroy();
	}
});

test('a stalled initial read transaction retries cleanly and restores data', async () => {
	const { doc, local, name } = await fixture();
	doc.getMap('items').set('saved', 'after-read-retry');
	await local.flush();
	await local.destroy();
	doc.destroy();

	const realTx = IDBDatabase.prototype.transaction;
	let readAttempts = 0;
	IDBDatabase.prototype.transaction = function (this: IDBDatabase, storeNames: string | Iterable<string>, mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
		if (mode === 'readonly' && ++readAttempts === 1) {
			const noopReq = () => ({});
			const fakeTx = {
				abort() {},
				objectStore() {
					return { getAll: noopReq, openKeyCursor: noopReq, get: noopReq, count: noopReq };
				}
			};
			return fakeTx as unknown as IDBTransaction;
		}
		return realTx.call(this, storeNames, mode, options);
	};

	const reloadedDoc = new Y.Doc({ gc: false });
	let reloaded: LocalPersistence | null = null;
	try {
		reloaded = new LocalPersistence(name, reloadedDoc, { openTimeoutMs: 200, readTimeoutMs: 25, startupRetries: 1 });
		await reloaded.whenSynced;
		assert.equal(readAttempts, 2);
		assert.equal(reloadedDoc.getMap('items').get('saved'), 'after-read-retry');
	} finally {
		IDBDatabase.prototype.transaction = realTx;
		await reloaded?.destroy();
		reloadedDoc.destroy();
	}
});

test('unexpected db.onclose transparently reopens IndexedDB on subsequent saves', async () => {
	const { doc, local, name } = await fixture();
	try {
		const originalDb = local.db!;
		originalDb.close();
		originalDb.onclose?.(new Event('close'));
		assert.equal(local.db, null);

		doc.getMap('items').set('after-close', 'persisted');
		await local.flush();
		assert.ok(local.db && local.db !== originalDb);
		await local.destroy();

		const verifyDoc = new Y.Doc({ gc: false });
		const verify = new LocalPersistence(name, verifyDoc);
		try {
			await verify.whenSynced;
			assert.equal(verifyDoc.getMap('items').get('after-close'), 'persisted');
		} finally { await verify.destroy(); verifyDoc.destroy(); }
	} finally { doc.destroy(); }
});

test('needsCompaction tracks in-memory record sizes across writes and compaction', async () => {
	const { doc, local } = await fixture();
	try {
		doc.getText('note').insert(0, 'x'.repeat(280_000));
		await local.flush();
		assert.equal(local.needsCompaction(), false);
		doc.getText('note').insert(0, 'y'.repeat(100_000));
		await local.flush();
		assert.equal(local.needsCompaction(), false);
		doc.getText('note').insert(0, 'z'.repeat(200_000));
		await local.flush();
		assert.equal(local.needsCompaction(), true);
		const result = await compactCache(await local.getDatabase(), { force: false });
		assert.equal(result.skipped, false);
		local.recordCompaction(result.recordsAfter, result.bytesAfter);
		assert.equal(local.needsCompaction(), false);
	} finally { await local.destroy(); doc.destroy(); }
});
