import * as Y from 'yjs';

export interface CacheCompaction {
	recordsBefore: number;
	recordsAfter: number;
	bytesBefore: number;
	bytesAfter: number;
	durationMs: number;
	/** True when the log was below the compaction thresholds and nothing was written. */
	skipped: boolean;
	/** Device totals after this compaction; absent when skipped. */
	written?: BytesWritten;
}

/** Automatic compaction rewrites the whole document into one row, so only do it
 * when the appended log is large relative to that snapshot (SSD endurance).
 * Appended rows hold just the edits, so a long log costs little to keep. */
export const COMPACT_MIN_TAIL_BYTES = 256 * 1024;
export const COMPACT_TAIL_RATIO = 1;
export const COMPACT_MAX_RECORDS = 5000;

/** Update payload bytes this device has written, persisted in the `custom` store. */
export interface BytesWritten { appended: number; rewritten: number }
export const BYTES_WRITTEN_KEY = 'bytesWritten';
export function readBytesWritten(value: unknown): BytesWritten {
	const v = value as Partial<BytesWritten> | undefined;
	return { appended: typeof v?.appended === 'number' ? v.appended : 0, rewritten: typeof v?.rewritten === 'number' ? v.rewritten : 0 };
}
/** Read-modify-write inside the caller's readwrite transaction, so concurrent
 * tabs serialize and no extra commit (disk sync) is needed. */
export function addBytesWritten(custom: IDBObjectStore, add: Partial<BytesWritten>, done?: (total: BytesWritten) => void) {
	const current = custom.get(BYTES_WRITTEN_KEY);
	current.onsuccess = () => {
		const total = readBytesWritten(current.result);
		total.appended += add.appended ?? 0;
		total.rewritten += add.rewritten ?? 0;
		custom.put(total, BYTES_WRITTEN_KEY);
		done?.(total);
	};
}

export function shouldCompact(sizes: number[]): boolean {
	if (sizes.length < 2) return false;
	if (sizes.length >= COMPACT_MAX_RECORDS) return true;
	// The first row is the last compacted snapshot (or the oldest update).
	const base = sizes[0];
	const tail = sizes.reduce((sum, size) => sum + size, 0) - base;
	return tail >= COMPACT_MIN_TAIL_BYTES && tail >= base * COMPACT_TAIL_RATIO;
}

function inspectCache(db: IDBDatabase, started: number): Promise<CacheCompaction> {
	return new Promise((resolve, reject) => {
		const transaction = db.transaction('updates', 'readonly');
		const request = transaction.objectStore('updates').getAll();
		let settled = false;
		const fail = (error: unknown) => {
			if (settled) return;
			settled = true;
			reject(error);
		};
		transaction.oncomplete = () => {
			if (settled) return;
			settled = true;
			try {
				const updates = request.result as Uint8Array[];
				const bytes = updates.reduce((size, update) => size + update.byteLength, 0);
				resolve({
					recordsBefore: updates.length,
					recordsAfter: updates.length,
					bytesBefore: bytes,
					bytesAfter: bytes,
					durationMs: performance.now() - started,
					skipped: !shouldCompact(updates.map(update => update.byteLength)),
				});
			} catch (error) { reject(error); }
		};
		transaction.onabort = () => fail(transaction.error ?? new Error('Cache inspection was interrupted.'));
		transaction.onerror = () => fail(transaction.error ?? new Error('Cache inspection failed.'));
	});
}

/** Merge the persisted log atomically. Read from storage, not just this tab's
 * document: other tabs and offline updates with missing dependencies must survive.
 * Merging retains Yjs identities, deleted content and snapshot history (no GC).
 * IndexedDB serializes other writers before/after this readwrite transaction. */
/** `force` (the manual Tidy button) compacts whenever there are 2+ rows;
 * otherwise shouldCompact() decides. Non-forced calls inspect in readonly mode
 * first so skipped checks never acquire an exclusive write lock. */
export async function compactCache(db: IDBDatabase, { force = true }: { force?: boolean } = {}): Promise<CacheCompaction> {
	const started = performance.now();
	if (!force) {
		const check = await inspectCache(db, started);
		if (check.skipped) return check;
	}
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(['updates', 'custom'], 'readwrite');
		const store = transaction.objectStore('updates');
		let result: CacheCompaction;
		let failure: unknown;
		let settled = false;
		const fail = (error: unknown) => {
			if (settled) return;
			settled = true;
			reject(error);
		};
		transaction.oncomplete = () => {
			if (settled) return;
			settled = true;
			resolve({ ...result, durationMs: performance.now() - started });
		};
		transaction.onabort = () => fail(failure ?? transaction.error ?? new Error('Cache compaction was interrupted.'));
		transaction.onerror = () => fail(failure ?? transaction.error ?? new Error('Cache compaction failed.'));
		const request = store.getAll();
		request.onsuccess = () => {
			try {
				const updates = request.result as Uint8Array[];
				const bytesBefore = updates.reduce((size, update) => size + update.byteLength, 0);
				result = { recordsBefore: updates.length, recordsAfter: updates.length, bytesBefore, bytesAfter: bytesBefore, durationMs: 0, skipped: true };
				if (updates.length < 2) return;
				if (!force && !shouldCompact(updates.map(update => update.byteLength))) return;
				result.skipped = false;
				const merged = Y.mergeUpdates(updates);
				// Clear and add commit together; a failure rolls both back. clear()
				// preserves the auto-increment counter used by y-indexeddb readers.
				store.clear();
				store.add(merged);
				addBytesWritten(transaction.objectStore('custom'), { rewritten: merged.byteLength }, total => { result.written = total; });
				result.recordsAfter = 1;
				result.bytesAfter = merged.byteLength;
			} catch (error) {
				failure = error;
				transaction.abort();
			}
		};
	});
}

export interface CacheMaintenance {
	/** Applies the threshold policy; most calls write nothing. */
	compact: () => Promise<unknown>;
	/** Fast in-memory check for whether compaction thresholds are met. */
	shouldCompact: () => boolean;
	/** Subscribe to completed local saves; returns an unsubscribe function. */
	onSaved: (listener: () => void) => () => void;
	onError: (error: unknown, trigger: 'visible' | 'saved') => void;
	target?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}

/** Never start IndexedDB readwrite transactions while a tab is hidden: iOS
 * Safari freezes backgrounded tabs immediately, which can leave an open
 * transaction locking IndexedDB for other tabs. Check in-memory thresholds
 * when returning to the foreground or after a save while visible. */
export function maintainCache({ compact, shouldCompact: needsCompact, onSaved, onError, target = globalThis.document }: CacheMaintenance): () => void {
	let stopped = false;
	const isVisible = () => !target || target.visibilityState !== 'hidden';
	const run = (trigger: 'visible' | 'saved') => {
		if (stopped || !isVisible() || !needsCompact()) return;
		void compact().catch(error => onError(error, trigger));
	};
	const visibility = () => { if (target?.visibilityState === 'visible') run('visible'); };
	const saved = () => run('saved');
	target?.addEventListener('visibilitychange', visibility);
	const unsubscribe = onSaved(saved);
	return () => {
		stopped = true;
		target?.removeEventListener('visibilitychange', visibility);
		unsubscribe();
	};
}
