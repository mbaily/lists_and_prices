import * as Y from 'yjs';
import { Observable } from 'lib0/observable';
import {
	addBytesWritten,
	readBytesWritten,
	BYTES_WRITTEN_KEY,
	COMPACT_MAX_RECORDS,
	COMPACT_MIN_TAIL_BYTES,
	COMPACT_TAIL_RATIO,
	type BytesWritten
} from './localCache';

export interface LocalPersistenceOptions {
	/** Max ms to wait for indexedDB.open() before retrying a stalled WebKit request. */
	openTimeoutMs?: number;
	/** Max ms to wait for IndexedDB read I/O (excluding synchronous Yjs replay). */
	readTimeoutMs?: number;
	/** Automatic retries when startup stalls on a hung IndexedDB request. */
	startupRetries?: number;
}

class StorageTimeoutError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'StorageTimeoutError';
	}
}

const DEFAULT_OPEN_TIMEOUT_MS = 4000;
const DEFAULT_READ_TIMEOUT_MS = 6000;
const DEFAULT_STARTUP_RETRIES = 1;
const STALL_MESSAGE = 'Local storage on this device did not respond. Tap Retry, reload the page, or close and reopen Safari.';

/** Uses the existing y-indexeddb database/stores without a migration or reset.
 * Unlike its fire-and-forget writes, saved events mean a transaction committed. */
export class LocalPersistence extends Observable<'synced' | 'saving' | 'saved' | 'error'> {
	db: IDBDatabase | null = null;
	synced = false;
	lastSyncAt: number | null = null;
	pendingSync = true;
	/** Rows believed stored; other tabs' rows are counted when refreshed. */
	storedRecords = 0;
	bytesWritten: BytesWritten = { appended: 0, rewritten: 0 };
	readonly whenSynced: Promise<void>;
	private updates: Uint8Array[] = [];
	private writing: Promise<void> | null = null;
	private opening: Promise<IDBDatabase> | null = null;
	private stopped = false;
	private revision = 0;
	private lastKey: IDBValidKey | undefined;
	private firstRecordBytes = 0;
	private totalRecordBytes = 0;
	private readonly openTimeoutMs: number;
	private readonly readTimeoutMs: number;
	private readonly startupRetries: number;

	constructor(readonly name: string, readonly doc: Y.Doc, options: LocalPersistenceOptions = {}) {
		super();
		this.openTimeoutMs = options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS;
		this.readTimeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
		this.startupRetries = options.startupRetries ?? DEFAULT_STARTUP_RETRIES;
		const initial = Y.encodeStateAsUpdate(doc);
		if (initial.length > 2) this.updates.push(initial);
		doc.on('update', this.changed);
		this.whenSynced = this.load();
		// Consumers receive the error event; also handle failures before they await.
		void this.whenSynced.catch(error => this.emit('error', [error]));
	}

	private changed = (update: Uint8Array, origin: unknown) => {
		if (origin === this || this.stopped) return;
		this.revision++;
		this.pendingSync = true;
		this.updates.push(update);
		this.emit('saving', []);
		if (this.synced) void this.flush().catch(() => {});
	};

	private openDb(): Promise<IDBDatabase> {
		return new Promise<IDBDatabase>((resolve, reject) => {
			let settled = false;
			const finish = (db: IDBDatabase) => {
				if (settled) {
					// Close late-arriving handles from a timed-out open so they never leak.
					db.close();
					return;
				}
				settled = true;
				clearTimeout(timer);
				resolve(db);
			};
			const fail = (error: unknown) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				reject(error);
			};
			const timer = this.openTimeoutMs > 0
				? setTimeout(() => fail(new StorageTimeoutError(STALL_MESSAGE)), this.openTimeoutMs)
				: undefined;
			let request: IDBOpenDBRequest;
			try {
				request = indexedDB.open(this.name);
			} catch (error) {
				fail(error);
				return;
			}
			request.onupgradeneeded = () => {
				const db = request.result;
				if (!db.objectStoreNames.contains('updates')) db.createObjectStore('updates', { autoIncrement: true });
				if (!db.objectStoreNames.contains('custom')) db.createObjectStore('custom');
			};
			request.onsuccess = () => finish(request.result);
			request.onerror = () => fail(request.error ?? new Error('Could not open local storage.'));
			request.onblocked = () => fail(new Error('Local storage is blocked by another app window. Close it and retry.'));
		});
	}

	private attachDb(db: IDBDatabase) {
		this.db = db;
		db.onversionchange = () => {
			db.close();
			if (this.db === db) this.db = null;
			this.emit('error', [new Error('Local storage changed in another window. Reopen the app.')]);
		};
		// iOS Safari can abnormally close idle connections when backgrounded.
		db.onclose = () => {
			if (this.db === db) this.db = null;
		};
	}

	private ensureDb(): Promise<IDBDatabase> {
		if (this.db) return Promise.resolve(this.db);
		if (this.opening) return this.opening;
		const pending = this.openDb().then(db => {
			if (this.stopped && this.updates.length === 0) {
				db.close();
				throw new Error('Local persistence is closed.');
			}
			this.attachDb(db);
			return db;
		}).finally(() => {
			if (this.opening === pending) this.opening = null;
		});
		this.opening = pending;
		return pending;
	}

	async getDatabase(): Promise<IDBDatabase> {
		await this.whenSynced;
		return this.ensureDb();
	}

	private async startTransaction(stores: string[], mode: IDBTransactionMode, options?: IDBTransactionOptions): Promise<IDBTransaction> {
		const db = await this.ensureDb();
		try {
			return options ? db.transaction(stores, mode, options) : db.transaction(stores, mode);
		} catch (error) {
			if (error instanceof DOMException && error.name === 'InvalidStateError') {
				if (this.db === db) this.db = null;
				try { db.close(); } catch { /* Already closed. */ }
				const reopened = await this.ensureDb();
				return options ? reopened.transaction(stores, mode, options) : reopened.transaction(stores, mode);
			}
			throw error;
		}
	}

	private async load() {
		let attempt = 0;
		while (true) {
			try {
				await this.ensureDb();
				await this.readStoredUpdates(this.readTimeoutMs);
				break;
			} catch (error) {
				if (!(error instanceof StorageTimeoutError) || attempt >= this.startupRetries || this.stopped) {
					throw error;
				}
				attempt++;
				if (this.db) {
					try { this.db.close(); } catch { /* Ignore close errors on stalled handle. */ }
					this.db = null;
				}
				this.lastKey = undefined;
			}
		}
		await this.writePending();
		if (this.stopped) return;
		this.synced = true;
		this.emit('synced', []);
	}

	private async readStoredUpdates(timeoutMs = 0) {
		const revision = this.revision;
		const fullRead = this.lastKey === undefined;
		const tx = await this.startTransaction(['updates', 'custom'], 'readonly');
		await new Promise<void>((resolve, reject) => {
			let settled = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const clearTimer = () => {
				if (timer !== undefined) {
					clearTimeout(timer);
					timer = undefined;
				}
			};
			const fail = (error: unknown) => {
				if (settled) return;
				settled = true;
				clearTimer();
				reject(error);
			};
			const armTimer = () => {
				clearTimer();
				if (timeoutMs <= 0) return;
				timer = setTimeout(() => {
					if (settled) return;
					try { tx.abort(); } catch { /* Transaction may already be inactive. */ }
					fail(new StorageTimeoutError(STALL_MESSAGE));
				}, timeoutMs);
			};
			armTimer();
			// Compaction preserves the key counter. Its replacement snapshot is a
			// newer record, so reading after the known key also handles compaction.
			const range = fullRead ? undefined : IDBKeyRange.lowerBound(this.lastKey!, true);
			const read = tx.objectStore('updates').getAll(range);
			const last = tx.objectStore('updates').openKeyCursor(null, 'prev');
			const lastSync = tx.objectStore('custom').get('lastSyncAt');
			const pending = tx.objectStore('custom').get('pendingSync');
			const confirmedKey = tx.objectStore('custom').get('syncedThroughKey');
			const written = tx.objectStore('custom').get(BYTES_WRITTEN_KEY);
			const count = tx.objectStore('updates').count();
			read.onsuccess = () => {
				if (settled) return;
				// Pause the I/O stall timer while synchronously replaying Yjs updates
				// so a large database on a slower phone never triggers a false timeout.
				clearTimer();
				try {
					if (!this.stopped) Y.transact(this.doc, () => {
						for (const update of read.result) Y.applyUpdate(this.doc, update, this);
					}, this);
					armTimer();
				} catch (error) {
					try { tx.abort(); } catch { /* Ignore abort errors. */ }
					fail(error);
				}
			};
			tx.oncomplete = () => {
				if (settled) return;
				settled = true;
				clearTimer();
				try {
					const updates = read.result as Uint8Array[];
					if (fullRead) {
						this.firstRecordBytes = updates[0]?.byteLength ?? 0;
						this.totalRecordBytes = updates.reduce((sum, update) => sum + update.byteLength, 0);
					} else {
						for (const update of updates) {
							if (this.firstRecordBytes === 0) this.firstRecordBytes = update.byteLength;
							this.totalRecordBytes += update.byteLength;
						}
					}
					this.lastKey = last.result?.key;
					this.storedRecords = count.result;
					this.bytesWritten = readBytesWritten(written.result);
					this.lastSyncAt = typeof lastSync.result === 'number' ? lastSync.result : null;
					this.pendingSync = this.revision !== revision || this.updates.length > 0 || pending.result !== false || confirmedKey.result !== this.lastKey;
					resolve();
				} catch (error) { reject(error); }
			};
			tx.onabort = () => fail(tx.error ?? new Error('Could not load local data.'));
			tx.onerror = () => fail(tx.error ?? new Error('Could not load local data.'));
		});
	}

	async refresh() {
		try {
			await this.flush();
			await this.readStoredUpdates(this.readTimeoutMs);
			await this.flush();
		} catch (error) { this.emit('error', [error]); throw error; }
	}

	private writePending(): Promise<void> {
		if (this.writing) return this.writing;
		this.writing = (async () => {
			while (this.updates.length) {
				const batch = this.updates.splice(0);
				try {
					const tx = await this.startTransaction(['updates', 'custom'], 'readwrite', { durability: 'strict' });
					await new Promise<void>((resolve, reject) => {
						let settled = false;
						const fail = (error: unknown) => {
							if (settled) return;
							settled = true;
							reject(error);
						};
						try {
							const last = tx.objectStore('updates').openKeyCursor(null, 'prev');
							const merged = Y.mergeUpdates(batch);
							const added = tx.objectStore('updates').add(merged);
							tx.objectStore('custom').put(this.pendingSync, 'pendingSync');
							addBytesWritten(tx.objectStore('custom'), { appended: merged.byteLength }, total => { this.bytesWritten = total; });
							tx.oncomplete = () => {
								if (settled) return;
								settled = true;
								try {
									// An intervening writer is included by refresh() before sync.
									if (last.result?.key !== this.lastKey) this.lastKey = undefined;
									else this.lastKey = added.result;
									this.storedRecords++;
									if (this.firstRecordBytes === 0) this.firstRecordBytes = merged.byteLength;
									this.totalRecordBytes += merged.byteLength;
									resolve();
								} catch (error) { reject(error); }
							};
							tx.onabort = () => fail(tx.error ?? new Error('Saving local data was interrupted.'));
							tx.onerror = () => fail(tx.error ?? new Error('Saving local data failed.'));
						} catch (error) {
							try { tx.abort(); } catch { /* Ignore abort errors. */ }
							fail(error);
						}
					});
				} catch (error) {
					this.updates.unshift(...batch);
					this.pendingSync = true;
					this.emit('error', [error]);
					throw error;
				}
			}
		})().finally(() => { this.writing = null; });
		return this.writing;
	}

	async flush(): Promise<void> {
		await this.whenSynced;
		do { await this.writePending(); } while (this.updates.length);
		this.emit('saved', []);
	}

	/** The metadata commits after all data writes, and never acknowledges edits
	 * made while the server exchange was in progress. */
	async markSynced(at: number, revision: number): Promise<boolean> {
		await this.flush();
		if (revision !== this.revision) return false;
		let confirmed = false;
		const tx = await this.startTransaction(['updates', 'custom'], 'readwrite', { durability: 'strict' });
		await new Promise<void>((resolve, reject) => {
			let settled = false;
			const fail = (error: unknown) => {
				if (settled) return;
				settled = true;
				reject(error);
			};
			tx.oncomplete = () => {
				if (settled) return;
				settled = true;
				resolve();
			};
			tx.onabort = () => fail(tx.error ?? new Error('Could not save sync confirmation.'));
			tx.onerror = () => fail(tx.error ?? new Error('Could not save sync confirmation.'));
			const last = tx.objectStore('updates').openKeyCursor(null, 'prev');
			last.onsuccess = () => {
				if (last.result?.key !== this.lastKey) return;
				confirmed = true;
				tx.objectStore('custom').put(at, 'lastSyncAt');
				tx.objectStore('custom').put(false, 'pendingSync');
				tx.objectStore('custom').put(this.lastKey, 'syncedThroughKey');
			};
		});
		if (!confirmed) return false;
		this.lastSyncAt = at;
		this.pendingSync = revision !== this.revision;
		return !this.pendingSync;
	}

	/** Fast in-memory check matching shouldCompact() without touching IndexedDB. */
	needsCompaction(): boolean {
		if (this.storedRecords < 2) return false;
		if (this.storedRecords >= COMPACT_MAX_RECORDS) return true;
		const tail = Math.max(0, this.totalRecordBytes - this.firstRecordBytes);
		return tail >= COMPACT_MIN_TAIL_BYTES && tail >= this.firstRecordBytes * COMPACT_TAIL_RATIO;
	}

	recordCompaction(recordsAfter: number, bytesAfter: number) {
		this.storedRecords = recordsAfter;
		this.firstRecordBytes = bytesAfter;
		this.totalRecordBytes = bytesAfter;
	}

	get currentRevision() { return this.revision; }

	async destroy() {
		this.stopped = true;
		this.doc.off('update', this.changed);
		try {
			if (this.synced || this.updates.length > 0) await this.flush();
		} finally {
			this.db?.close();
			this.db = null;
		}
	}
}
