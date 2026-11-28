import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { IndexeddbPersistence, storeState } from 'y-indexeddb';
import { LocalPersistence } from '../src/lib/localPersistence.ts';
import { compactCache, maintainCache, shouldCompact, COMPACT_MAX_RECORDS } from '../src/lib/localCache.ts';

function rows(db: IDBDatabase): Promise<Uint8Array[]> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction('updates', 'readonly');
		const read = tx.objectStore('updates').getAll();
		tx.oncomplete = () => resolve(read.result);
		tx.onabort = () => reject(tx.error);
	});
}
function append(db: IDBDatabase, updates: Uint8Array[]): Promise<void> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction('updates', 'readwrite');
		for (const update of updates) tx.objectStore('updates').add(update);
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
	});
}
async function fixture() {
	const doc = new Y.Doc({ gc: false });
	const name = 'test-cache-' + crypto.randomUUID();
	const provider = new IndexeddbPersistence(name, doc);
	await provider.whenSynced;
	return { doc, name, provider, db: provider.db! };
}

test('compaction below the 500-record library threshold preserves offline edits and deleted snapshot content', async () => {
	const { doc, provider, db, name } = await fixture();
	try {
		const text = doc.getText('note');
		text.insert(0, 'Historical note');
		const snapshot = Y.snapshot(doc);
		text.delete(0, text.length);
		text.insert(0, 'Offline edited note');
		await append(db, Array.from({ length: 100 }, () => Y.encodeStateAsUpdate(doc)));
		const before = await rows(db);
		assert.ok(before.length < 500);
		const result = await compactCache(db);
		assert.equal(result.recordsAfter, 1);
		assert.ok(result.bytesAfter < result.bytesBefore / 50);
		assert.equal((await rows(db)).length, 1);
		await provider.destroy();
		const fresh = new Y.Doc({ gc: false });
		const reloaded = new IndexeddbPersistence(name, fresh);
		try {
			await reloaded.whenSynced;
			assert.equal(fresh.getText('note').toString(), 'Offline edited note');
			assert.deepEqual(Y.encodeStateVector(fresh), Y.encodeStateVector(doc));
			const historical = Y.createDocFromSnapshot(fresh, snapshot);
			assert.equal(historical.getText('note').toString(), 'Historical note');
			historical.destroy();
		} finally { await reloaded.destroy(); fresh.destroy(); }
	} finally { await provider.destroy(); doc.destroy(); }
});

test('compaction retains unseen writes from other tabs and writes queued during compaction', async () => {
	const { doc, provider, db } = await fixture();
	const other = new Y.Doc({ gc: false });
	try {
		other.getMap('items').set('other-tab', 'unsynced');
		await append(db, [Y.encodeStateAsUpdate(other)]);
		assert.equal(doc.getMap('items').get('other-tab'), undefined);
		const compacting = compactCache(db);
		other.getMap('items').set('queued', 'also unsynced');
		const writing = append(db, [Y.encodeStateAsUpdate(other)]);
		await Promise.all([compacting, writing]);
		const restored = new Y.Doc({ gc: false });
		for (const update of await rows(db)) Y.applyUpdate(restored, update);
		assert.equal(restored.getMap('items').get('other-tab'), 'unsynced');
		assert.equal(restored.getMap('items').get('queued'), 'also unsynced');
		restored.destroy();
	} finally { await provider.destroy(); doc.destroy(); other.destroy(); }
});

test('compaction preserves pending updates whose dependencies have not arrived yet', async () => {
	const { doc, provider, db } = await fixture();
	const remote = new Y.Doc({ gc: false });
	try {
		remote.getText('note').insert(0, 'First');
		const dependency = Y.encodeStateAsUpdate(remote);
		const vector = Y.encodeStateVector(remote);
		remote.getText('note').insert(5, ' second');
		await append(db, [Y.encodeStateAsUpdate(remote, vector)]);
		await compactCache(db);
		const restored = new Y.Doc({ gc: false });
		for (const update of await rows(db)) Y.applyUpdate(restored, update);
		assert.equal(restored.getText('note').length, 0);
		Y.applyUpdate(restored, dependency);
		assert.equal(restored.getText('note').toString(), 'First second');
		restored.destroy();
	} finally { await provider.destroy(); doc.destroy(); remote.destroy(); }
});

test('a failed merge leaves every stored update unchanged', async () => {
	const { doc, provider, db } = await fixture();
	try {
		doc.getMap('items').set('offline', 'keep');
		await append(db, [new Uint8Array([255])]);
		const before = await rows(db);
		await assert.rejects(compactCache(db));
		assert.deepEqual(await rows(db), before);
	} finally { await provider.destroy(); doc.destroy(); }
});

test('a failed replacement rolls back the cleared records', async (t) => {
	const { doc, provider, db } = await fixture();
	try {
		doc.getMap('items').set('offline', 'keep');
		const before = await rows(db);
		const add = t.mock.method(IDBObjectStore.prototype, 'add', function () {
			throw new DOMException('Simulated storage failure', 'QuotaExceededError');
		});
		await assert.rejects(compactCache(db), /Simulated storage failure/);
		add.mock.restore();
		assert.deepEqual(await rows(db), before);
	} finally { await provider.destroy(); doc.destroy(); }
});

test('provider persistence and its own compaction still work after cache replacement', async () => {
	const { doc, provider, db } = await fixture();
	try {
		doc.getMap('items').set('first', 'before');
		await compactCache(db);
		doc.getMap('items').set('later', 'after');
		await storeState(provider);
		await compactCache(db);
		doc.getMap('items').delete('first');
		const restored = new Y.Doc({ gc: false });
		for (const update of await rows(db)) Y.applyUpdate(restored, update);
		assert.equal(restored.getMap('items').get('later'), 'after');
		assert.equal(restored.getMap('items').has('first'), false);
		restored.destroy();
	} finally { await provider.destroy(); doc.destroy(); }
});

test('maintenance checks when hidden and at the row cap, never on a timer, and stops on teardown', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout'] });
	const target = new EventTarget() as EventTarget & { visibilityState: string };
	target.visibilityState = 'visible';
	let calls = 0;
	let records = 10;
	const saved = new Set<() => void>();
	const stop = maintainCache({
		compact: async () => { calls++; },
		records: () => records,
		onSaved: listener => { saved.add(listener); return () => saved.delete(listener); },
		onError: error => { throw error; },
		target: target as unknown as Document,
	});
	t.mock.timers.tick(120_000);
	for (const listener of saved) listener();
	assert.equal(calls, 0);
	target.dispatchEvent(new Event('visibilitychange'));
	assert.equal(calls, 0);
	target.visibilityState = 'hidden';
	target.dispatchEvent(new Event('visibilitychange'));
	assert.equal(calls, 1);
	records = COMPACT_MAX_RECORDS;
	for (const listener of saved) listener();
	assert.equal(calls, 2);
	stop();
	assert.equal(saved.size, 0);
	target.dispatchEvent(new Event('visibilitychange'));
	assert.equal(calls, 2);
});

test('maintenance reports which trigger failed', async () => {
	const target = new EventTarget() as EventTarget & { visibilityState: string };
	target.visibilityState = 'hidden';
	const failures: string[] = [];
	const saved = new Set<() => void>();
	const stop = maintainCache({
		compact: async () => { throw new Error('disk full'); },
		records: () => COMPACT_MAX_RECORDS,
		onSaved: listener => { saved.add(listener); return () => saved.delete(listener); },
		onError: (error, trigger) => { failures.push(`${trigger}: ${(error as Error).message}`); },
		target: target as unknown as Document,
	});
	target.dispatchEvent(new Event('visibilitychange'));
	for (const listener of saved) listener();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.deepEqual(failures, ['hidden: disk full', 'row-cap: disk full']);
	stop();
});

test('automatic compaction skips small logs and runs once the tail outgrows the snapshot', async () => {
	const { doc, provider, db } = await fixture();
	const source = new Y.Doc({ gc: false });
	try {
		source.getText('note').insert(0, 'x'.repeat(300_000));
		await append(db, [Y.encodeStateAsUpdate(source)]);
		await compactCache(db);
		const base = (await rows(db))[0].byteLength;
		let vector = Y.encodeStateVector(source);
		source.getText('note').insert(0, 'y'.repeat(Math.ceil(base * 0.9)));
		await append(db, [Y.encodeStateAsUpdate(source, vector)]);
		const skipped = await compactCache(db, { force: false });
		assert.equal(skipped.skipped, true);
		assert.equal((await rows(db)).length, 2);
		vector = Y.encodeStateVector(source);
		source.getText('note').insert(0, 'z'.repeat(Math.ceil(base * 0.2)));
		await append(db, [Y.encodeStateAsUpdate(source, vector)]);
		const compacted = await compactCache(db, { force: false });
		assert.equal(compacted.skipped, false);
		assert.equal((await rows(db)).length, 1);
	} finally { await provider.destroy(); doc.destroy(); source.destroy(); }
});

test('shouldCompact thresholds', () => {
	assert.equal(shouldCompact([1000]), false);
	assert.equal(shouldCompact([1_000_000, 900_000]), false);
	assert.equal(shouldCompact([1_000_000, 600_000, 400_000]), true);
	assert.equal(shouldCompact([10_000, 200_000]), false);
	assert.equal(shouldCompact([10_000, 300_000]), true);
	assert.equal(shouldCompact(Array(COMPACT_MAX_RECORDS - 1).fill(10)), false);
	assert.equal(shouldCompact(Array(COMPACT_MAX_RECORDS).fill(10)), true);
});

test('bytes written are counted per device for appends and rewrites and survive reload', async () => {
	const name = 'test-written-' + crypto.randomUUID();
	const doc = new Y.Doc({ gc: false });
	const local = new LocalPersistence(name, doc);
	await local.whenSynced;
	doc.getText('note').insert(0, 'hello');
	await local.flush();
	doc.getText('note').insert(5, ' world');
	await local.flush();
	assert.equal(local.storedRecords, 2);
	const appended = (await rows(local.db!)).reduce((sum, row) => sum + row.byteLength, 0);
	assert.deepEqual(local.bytesWritten, { appended, rewritten: 0 });
	const result = await compactCache(local.db!);
	assert.deepEqual(result.written, { appended, rewritten: result.bytesAfter });
	await local.destroy();
	const reloaded = new LocalPersistence(name, new Y.Doc({ gc: false }));
	await reloaded.whenSynced;
	assert.deepEqual(reloaded.bytesWritten, { appended, rewritten: result.bytesAfter });
	assert.equal(reloaded.storedRecords, 1);
	await reloaded.destroy();
	doc.destroy();
});
