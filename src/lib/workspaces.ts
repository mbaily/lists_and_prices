import type { Doc } from 'yjs';
import { DEFAULT, isWorkspaceId } from './workspaceId';

export type Kind = 'workspace' | 'folder';
export type Entry = { id: string; name: string; kind: Kind; parent: string; order: number; deleted: boolean };
type Placement = Pick<Entry, 'parent' | 'order'>;

// Separate keys let a rename, a move and a deletion merge independently.
// Default is implicit so two offline clients never race to initialise it.
export function readDirectory(doc: Doc) {
	const kinds = doc.getMap<Kind>('kinds');
	const names = doc.getMap<string>('names');
	const positions = doc.getMap<Placement>('positions');
	const trash = doc.getMap<boolean>('trash');
	const entries = new Map<string, Entry>();
	function add(id: string, kind: Kind) {
		const pos = positions.get(id);
		entries.set(id, { id, kind, name: names.get(id) || (id === DEFAULT ? 'Default' : 'Untitled'),
			parent: pos?.parent ?? '', order: pos?.order ?? 0, deleted: id !== DEFAULT && !!trash.get(id) });
	}
	add(DEFAULT, 'workspace');
	for (const [id, kind] of kinds) if (isWorkspaceId(id) && (kind === 'workspace' || kind === 'folder')) add(id, kind);

	// Concurrent moves may form a cycle. Break it at the same ID on every
	// replica without writing repairs back over a more recent offline move.
	const done = new Set<string>();
	for (const entry of entries.values()) {
		const path = new Set<string>();
		let node = entry;
		while (!done.has(node.id)) {
			if (path.has(node.id)) {
				const chain = [...path];
				entries.get(chain.slice(chain.indexOf(node.id)).sort()[0])!.parent = '';
				break;
			}
			path.add(node.id);
			const parent = entries.get(node.parent);
			if (!parent || parent.deleted || parent.kind !== 'folder') { node.parent = ''; break; }
			node = parent;
		}
		for (const id of path) done.add(id);
	}
	return [...entries.values()].sort((a,b) => a.order - b.order || (a.id < b.id ? -1 : 1));
}

export function canMove(entries: Entry[], id: string, parent: string) {
	while (parent) {
		const folder = entries.find(e => e.id === parent);
		if (!folder || folder.deleted || folder.kind !== 'folder' || folder.id === id) return false;
		parent = folder.parent;
	}
	return true;
}

export function saveEntry(doc: Doc, kind: Kind, name: string, parent: string, existing?: string) {
	const entries = readDirectory(doc);
	const id = existing ?? crypto.randomUUID();
	const previous = entries.find(e => e.id === id);
	if (!name.trim()) throw new Error('Enter a name.');
	if (existing && (!previous || previous.deleted || previous.kind !== kind)) throw new Error('This entry is unavailable.');
	if (!canMove(entries, id, parent)) throw new Error('Choose another folder.');
	doc.transact(() => {
		if (!previous) doc.getMap('kinds').set(id, kind);
		if (previous?.name !== name.trim()) doc.getMap('names').set(id, name.trim());
		if (previous?.parent !== parent) doc.getMap('positions').set(id, { parent, order: (entries.at(-1)?.order ?? 0) + 1 });
	});
	return id;
}

export function setDeleted(doc: Doc, id: string, deleted: boolean) {
	const entries = readDirectory(doc);
	if (id === DEFAULT || !entries.some(e => e.id === id)) throw new Error('This entry cannot be deleted.');
	if (deleted && entries.some(e => e.parent === id && !e.deleted)) throw new Error('Move or delete the contents of this folder first.');
	doc.getMap('trash').set(id, deleted);
}
