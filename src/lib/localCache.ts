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

/** Merge the persisted log atomically. Read from storage, not just this tab's
 * document: other tabs and offline updates with missing dependencies must survive.
 * Merging retains Yjs identities, deleted content and snapshot history (no GC).
 * IndexedDB serializes other writers before/after this readwrite transaction. */
/** `force` (the manual Tidy button) compacts whenever there are 2+ rows;
 * otherwise shouldCompact() decides. */
export function compactCache(db: IDBDatabase, { force = true }: { force?: boolean } = {}): Promise<CacheCompaction> {
	return new Promise((resolve, reject) => {
		const started = performance.now();
		const transaction = db.transaction(['updates', 'custom'], 'readwrite');
		const store = transaction.objectStore('updates');
		let result: CacheCompaction;
		let failure: unknown;
		transaction.oncomplete = () => resolve({ ...result, durationMs: performance.now() - started });
		transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('Cache compaction was interrupted.'));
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
	/** Rows this device believes are stored (counted as it saves). */
	records: () => number;
	/** Subscribe to completed local saves; returns an unsubscribe function. */
	onSaved: (listener: () => void) => () => void;
	onError: (error: unknown, trigger: 'hidden' | 'row-cap') => void;
	target?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}

/** Check when the tab is hidden, and mid-session only once the row cap is
 * reached, so compaction never runs on a timer while typing. */
export function maintainCache({ compact, records, onSaved, onError, target = globalThis.document }: CacheMaintenance): () => void {
	let stopped = false;
	const run = (trigger: 'hidden' | 'row-cap') => { if (!stopped) void compact().catch(error => onError(error, trigger)); };
	const visibility = () => { if (target?.visibilityState === 'hidden') run('hidden'); };
	const saved = () => { if (records() >= COMPACT_MAX_RECORDS) run('row-cap'); };
	target?.addEventListener('visibilitychange', visibility);
	const unsubscribe = onSaved(saved);
	return () => {
		stopped = true;
		target?.removeEventListener('visibilitychange', visibility);
		unsubscribe();
	};
}
