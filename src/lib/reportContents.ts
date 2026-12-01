export type ReportContentsEntry = {
	kind: 'folder' | 'list' | 'item' | 'section';
	id: string;
	label: string;
	children: ReportContentsEntry[];
};

type ReportFolderSection = {
	folderId: string;
	folderName: string;
	parentId: string | null;
	lists: { listId: string; listName: string; items: { id: string; name: string }[] }[];
};

export function reportAnchor(kind: 'folder' | 'list' | 'item', id: string): string {
	// Keep the ID safe in HTML attributes and fragments, even for imported IDs.
	return `report-${kind}-${id.replace(/[^a-zA-Z0-9_-]/g, char => `~${char.charCodeAt(0).toString(16)}~`)}`;
}

/** Index the sections already rendered by the report, in sibling order. */
export function buildReportContents(folders: ReportFolderSection[], itemLabel: (name: string) => string): ReportContentsEntry[] {
	const entries = new Map<string, ReportContentsEntry>(folders.map(folder => [folder.folderId, {
		kind: 'folder',
		id: reportAnchor('folder', folder.folderId),
		label: folder.folderName,
		children: folder.lists.map((list): ReportContentsEntry => ({
			kind: 'list',
			id: reportAnchor('list', list.listId),
			label: list.listName,
			children: list.items.map(item => ({
				kind: 'item',
				id: reportAnchor('item', item.id),
				label: itemLabel(item.name).trim() || 'Untitled item',
				children: []
			}))
		}))
	}]));
	const roots: ReportContentsEntry[] = [];
	for (const { folderId, parentId } of folders) {
		const parent = parentId === null ? undefined : entries.get(parentId);
		(parent?.children ?? roots).push(entries.get(folderId)!);
	}
	return roots;
}
