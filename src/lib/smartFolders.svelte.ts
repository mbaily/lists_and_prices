/**
 * Smart folder (report) configuration — stored in the shared Y.Doc so it
 * syncs across devices just like folders, lists and items.
 *
 * Legacy JSON assignments are a read-only baseline. New writes use one CRDT
 * key per report/folder membership, so independent offline changes merge.
 *
 * The exported `smartFolders` is a plain reactive $state mirror that
 * HomeScreen components read directly; it is re-derived on every docState
 * tick so it stays live.
 */
import { getDoc, getMutableDoc, docState } from './yjsStore.svelte';
import { readReportAssignments, reportQueries, reportTablesOfContents, setReportMembership } from './reportAssignments';
import { parseSmartReportQuery } from './smartReportQuery';

function readAll(): Record<string, string[]> {
	try {
		return readReportAssignments(getDoc());
	} catch {
		return {};
	}
}

export type SmartFolderMap = Record<string, string[]>;

// Re-derive on every Yjs update tick so the UI stays reactive.
const _smartFolders: SmartFolderMap = $derived.by(() => {
	void docState.version; // subscribe to Yjs updates
	return readAll();
});
export function getSmartFolders(): SmartFolderMap { return _smartFolders; }

const queries = $derived.by(() => {
	void docState.version;
	try { return new Map(reportQueries(getDoc())); } catch { return new Map<string, string>(); }
});

export function getReportQueries(): ReadonlyMap<string, string> { return queries; }

export function saveReportQuery(name: string, source: string, editing: boolean): void {
	name = name.trim();
	if (!name) throw new Error('Enter a report name.');
	parseSmartReportQuery(source);
	const doc = getMutableDoc();
	const stored = reportQueries(doc);
	if (editing ? !stored.has(name) : stored.has(name) || Object.hasOwn(readReportAssignments(doc), name)) {
		throw new Error(editing ? 'This query report was deleted.' : 'A report with that name already exists.');
	}
	stored.set(name, source.trim());
}

export function showReportContents(reportName: string): boolean {
	void docState.version;
	return reportTablesOfContents(getDoc()).get(reportName) === true;
}

export function setReportContents(reportName: string, show: boolean): void {
	const doc = getMutableDoc();
	if (Object.hasOwn(readReportAssignments(doc), reportName)) reportTablesOfContents(doc).set(reportName, show);
}

export function assignToReport(folderId: string, reportName: string) {
	const doc = getMutableDoc();
	if (reportQueries(doc).has(reportName)) return;
	doc.transact(() => setReportMembership(doc, reportName, folderId, true));
}

export function removeFromReport(folderId: string, reportName: string) {
	const doc = getMutableDoc();
	doc.transact(() => setReportMembership(doc, reportName, folderId, false));
}

export function deleteReport(reportName: string) {
	const doc = getMutableDoc();
	doc.transact(() => {
		for (const id of readReportAssignments(doc)[reportName] ?? []) setReportMembership(doc, reportName, id, false);
		doc.getMap('smart-folders').delete(reportName);
		reportTablesOfContents(doc).delete(reportName);
		reportQueries(doc).delete(reportName);
	});
}

/** Called by deleteFolder to purge a folder ID from all reports. */
export function removeFromAllReports(folderId: string) {
	const doc = getMutableDoc();
	doc.transact(() => {
		for (const [name, ids] of Object.entries(readReportAssignments(doc))) {
			if (ids.includes(folderId)) setReportMembership(doc, name, folderId, false);
		}
	});
}
