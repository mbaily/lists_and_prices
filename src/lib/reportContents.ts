export type ReportContentsEntry = {
	kind: 'folder' | 'list' | 'item' | 'section';
	id: string;
	label: string;
	children: ReportContentsEntry[];
};

type ReportIndexItem = { id: string; name: string };
type ReportIndexListFolder = { folderId: string; folderName: string; parentId: string | null; items: ReportIndexItem[] };
type ReportIndexEntry =
	| { kind: 'item'; item: ReportIndexItem }
	| { kind: 'folder'; folderId: string; folderName: string; entries: ReportIndexEntry[] };

type ReportFolderSection = {
	folderId: string;
	folderName: string;
	parentId: string | null;
	lists: { listId: string; listName: string; items?: ReportIndexItem[]; folders?: ReportIndexListFolder[]; entries?: ReportIndexEntry[] }[];
};

export function reportAnchor(kind: 'folder' | 'list' | 'list-folder' | 'item', id: string): string {
	// Keep the ID safe in HTML attributes and fragments, even for imported IDs.
	return `report-${kind}-${id.replace(/[^a-zA-Z0-9_-]/g, char => `~${char.charCodeAt(0).toString(16)}~`)}`;
}

/** Index the sections already rendered by the report, in sibling order. */
export function buildReportContents(folders: ReportFolderSection[], itemLabel: (name: string) => string): ReportContentsEntry[] {
	function indexItems(items: ReportIndexItem[]): ReportContentsEntry[] {
		return items.map(item => ({
			kind: 'item', id: reportAnchor('item', item.id), label: itemLabel(item.name).trim() || 'Untitled item', children: []
		}));
	}
	function indexEntries(entries: ReportIndexEntry[]): ReportContentsEntry[] {
		return entries.map(entry => entry.kind === 'item'
			? { kind: 'item', id: reportAnchor('item', entry.item.id), label: itemLabel(entry.item.name).trim() || 'Untitled item', children: [] }
			: { kind: 'folder', id: reportAnchor('list-folder', entry.folderId), label: entry.folderName, children: indexEntries(entry.entries) }
		);
	}
	function indexList(list: ReportFolderSection['lists'][number]): ReportContentsEntry {
		if (list.entries) {
			return { kind: 'list', id: reportAnchor('list', list.listId), label: list.listName, children: indexEntries(list.entries) };
		}
		const children = indexItems(list.items ?? []);
		const folders = list.folders ?? [];
		const entries = new Map<string, ReportContentsEntry>(folders.map(folder => [folder.folderId, {
			kind: 'folder', id: reportAnchor('list-folder', folder.folderId), label: folder.folderName, children: indexItems(folder.items)
		}]));
		for (const { folderId, parentId } of folders) {
			const parent = parentId === null ? undefined : entries.get(parentId);
			(parent?.children ?? children).push(entries.get(folderId)!);
		}
		return { kind: 'list', id: reportAnchor('list', list.listId), label: list.listName, children };
	}
	const entries = new Map<string, ReportContentsEntry>(folders.map(folder => [folder.folderId, {
		kind: 'folder',
		id: reportAnchor('folder', folder.folderId),
		label: folder.folderName,
		children: folder.lists.map(indexList)
	}]));
	const roots: ReportContentsEntry[] = [];
	for (const { folderId, parentId } of folders) {
		const parent = parentId === null ? undefined : entries.get(parentId);
		(parent?.children ?? roots).push(entries.get(folderId)!);
	}
	return roots;
}
