<script lang="ts">
	import { appUrl, yjsUrl } from '$lib/urls';
	import { tick, untrack } from 'svelte';
	import {
		mergeSavedSearches,
		readFolders,
		readLists,
		readAllItems,
		createFolder,
		createList,
		createItem,
		deleteFolder,
		deleteList,
		updateFolder,
		updateList,
		reorderMixedItems,
		reorderFolders,
		reorderLists,
		readListsInTreeOrder,
		toggleFavourite,
		buildFavouriteEntries,
		readFavouriteFolders,
		isDescendant,
		isFolderEffectivelyArchived,
		isListEffectivelyArchived,
		archiveFolder,
		unarchiveFolder,
		archiveList,
		unarchiveList,
		readSheets,
		deleteSheet,
		updateSheet,
		isItemDone,
		type Folder,
		type ListMeta,
		type SheetMeta,
		type Item,
		type ListFolder,
		readListFolders
	} from '$lib/data';
	import { listFolderPathLabel } from '$lib/listFolders';
	import { workspace, syncState, docState, idbSynced, localSaveState, retryLocalLoad, commitState, exitCommitView, undoLastAction, canUndo, getUndoCount } from '$lib/yjsStore.svelte';
	import { auth } from '$lib/auth.svelte';
	import { settings, updateSettings } from '$lib/settings.svelte';
	import { createSearchMatcher, searchTerms, matchedTermIndexes, groupSearchResults, type SearchMode, type SearchGrouping, type SearchGroup } from '$lib/homeSearch';
	import { getInsertionOrder } from '$lib/hierarchy';
	import { DEFAULT_MARK_NAME, setDestinationMark } from '$lib/destinationMarks';
	import { getSmartFolders, getReportQueries, assignToReport, removeFromReport, deleteReport, showReportContents, setReportContents } from '$lib/smartFolders.svelte';
	import { buildReportContents, reportAnchor, type ReportContentsEntry } from '$lib/reportContents';
	import { reportTodoCheckbox } from '$lib/reportTodoCheckbox';
	import reportContentsCss from '$lib/reportContents.css?raw';
	import { extractTags, splitWithTags } from '$lib/tags';
	import ListScreen from './ListScreen.svelte';
	import SpreadsheetScreen from './SpreadsheetScreen.svelte';
	import ColorPicker from './ColorPicker.svelte';
	import SettingsScreen from './SettingsScreen.svelte';
	import SyncBadge from './SyncBadge.svelte';
	import SWBadge from './SWBadge.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import RowMenu from './RowMenu.svelte';
	import InfoDialog from './InfoDialog.svelte';
	import SmartReportQueryDialog from './SmartReportQueryDialog.svelte';
	import FolderCheckboxesDialog from './FolderCheckboxesDialog.svelte';
	import FolderDefaultItemsDialog from './FolderDefaultItemsDialog.svelte';
	import SavedSearchesDialog from './SavedSearchesDialog.svelte';
	import CommitsScreen from './CommitsScreen.svelte';
	import FavouritesOrderScreen from './FavouritesOrderScreen.svelte';
	import FavouritesBar from './FavouritesBar.svelte';
	import NearbyErrandsScreen from './NearbyErrandsScreen.svelte';
	import { armNearbyReturnSnapshot, clearNearbyReturnSnapshot } from '$lib/nearbyIndex';
	import Breadcrumb from './Breadcrumb.svelte';
	import WikiModal from './WikiModal.svelte';
	import { readWikiPage } from '$lib/wiki/data';
	import { getDoc } from '$lib/yjsStore.svelte';

	let { onLogout }: { onLogout: () => void } = $props();
	let showUndoConfirm = $state(false);

	// ── URL hash navigation ──────────────────────────────────────────────────────
	// Format: #f/id1/id2  (folder path, skipping the implicit null root)
	//         #l/listId   (open list)
	//         #l/listId/folderId (open a folder inside a list)
	//         #           (root / home)
	function buildHash(crumbs: (string | null)[], listId: string | null, nearby = false, listFolderId: string | null = null): string {
		if (nearby) return '#nearby';
		if (listId) return listFolderId ? `#l/${listId}/${listFolderId}` : `#l/${listId}`;
		// crumbs[0] is always null (root) — skip it
		const ids = crumbs.slice(1).filter((id): id is string => id !== null);
		return ids.length ? `#f/${ids.join('/')}` : '#';
	}

	function parseHash(): { breadcrumb: (string | null)[], openListId: string | null, listFolderId?: string | null, nearby?: boolean, wikiPage?: string, itemId?: string } {
		if (typeof window === 'undefined') return { breadcrumb: [null], openListId: null };
		const hash = window.location.hash.slice(1); // strip '#'
		if (hash === 'nearby') return { breadcrumb: [null], openListId: null, nearby: true };
		if (hash.startsWith('l/')) {
			const [listId, listFolderId] = hash.slice(2).split('/');
			return { breadcrumb: [null], openListId: listId || null, listFolderId: listFolderId || null };
		}
		if (hash.startsWith('f/')) {
			const parts = hash.slice(2).split('/').filter(Boolean);
			return { breadcrumb: [null, ...parts], openListId: null };
		}
		if (hash.startsWith('wiki:') || hash.startsWith('wiki/') || hash.startsWith('wiki=') || hash.startsWith('w/')) {
			const slug = hash.startsWith('wiki:') ? hash.slice(5) :
			             hash.startsWith('wiki/') ? hash.slice(5) :
			             hash.startsWith('wiki=') ? hash.slice(5) : hash.slice(2);
			return { breadcrumb: [null], openListId: null, wikiPage: decodeURIComponent(slug) };
		}
		if (hash.startsWith('item:') || hash.startsWith('i/')) {
			const id = hash.startsWith('item:') ? hash.slice(5) : hash.slice(2);
			return { breadcrumb: [null], openListId: null, itemId: decodeURIComponent(id) };
		}
		return { breadcrumb: [null], openListId: null };
	}

	const _init = parseHash();

	// ── Navigation state ────────────────────────────────────────────────────────
	// breadcrumb is an array of folder ids. null means root.
	// Special virtual folder id for the Archived view
	const ARCHIVE_ID = '__archive__';
	
	let breadcrumb = $state<(string | null)[]>(_init.breadcrumb);
	let currentFolderId = $derived(breadcrumb[breadcrumb.length - 1]);

	// ── View state ──────────────────────────────────────────────────────────────
	let openListId = $state<string | null>(_init.openListId);
	// The folder inside the open list. Opening another list resets it to the
	// list root unless the folder was chosen together with the list.
	let openListFolderId = $state<string | null>(_init.listFolderId ?? null);
	let listFolderOwnerId: string | null = _init.openListId;
	let listFolderChosen = false;
	function openListAt(listId: string, listFolderId: string | null) {
		if (listId !== openListId) listFolderChosen = true;
		openListId = listId;
		openListFolderId = listFolderId;
	}
	$effect.pre(() => {
		const id = openListId;
		untrack(() => {
			if (id === listFolderOwnerId) return;
			if (!listFolderChosen) openListFolderId = null;
			listFolderChosen = false;
			listFolderOwnerId = id;
		});
	});
	let openItemId = $state<string | null>(null);
	let pendingItemId = $state<string | null>(_init.itemId ?? null);

	$effect(() => {
		if (pendingItemId) {
			const item = readAllItems().find((it) => it.id === pendingItemId);
			if (item) {
				openListId = item.listId;
				openItemId = pendingItemId;
				pendingItemId = null;
			}
		}
	});
	let nearbyOpenedTarget = $state<{ listId: string; itemId: string | null } | null>(null);
	let showSettings = $state(false);
	let showNearby = $state(_init.nearby ?? false);
	let showFavouritesOrder = $state(false);
	let previousListId = $state<string | null>(null);
	let showCommitsModal = $state(false);
	let showWikiModal = $state(Boolean(_init.wikiPage));
	let wikiInitialPage = $state(_init.wikiPage || 'start');

	function openFromWiki(listId: string, itemId: string | null = null) {
		showWikiModal = false;
		openListId = listId;
		openItemId = itemId;
	}

	function openFromNearby(listId: string, itemId: string | null = null) {
		showNearby = false;
		openListId = listId;
		openItemId = itemId;
		nearbyOpenedTarget = { listId, itemId };
	}

	function returnToNearby() {
		openListId = null;
		openItemId = null;
		nearbyOpenedTarget = null;
		showNearby = true;
	}

	let cursorMemory = $state<Record<string, string>>(
		(typeof sessionStorage !== 'undefined')
			? (function(){ try { return JSON.parse(sessionStorage.getItem('pnl-cursor-memory') || '{}'); } catch { return {}; } })()
			: {}
	);

	$effect(() => {
		if (typeof sessionStorage !== 'undefined') {
			sessionStorage.setItem('pnl-cursor-memory', JSON.stringify(cursorMemory));
		}
	});



	function handleGlobalKeydown(e: KeyboardEvent) {
		if (showNearby) {
			if (e.key === 'Escape' && !document.querySelector('.backdrop') && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLSelectElement)) { e.preventDefault(); showNearby = false; }
			return;
		}
		if (searchFullScreen && e.key === 'Escape') { e.preventDefault(); searchFullScreenWanted = false; return; }
		// Do not trigger global shortcuts if the user is typing in an input
		if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable)) return;
		
		// Or if a modal/overlay is open
		if (showSettings || showFavouritesOrder || showNewFolder || showNewList || showReportsMenu || showSavedSearches || infoTarget || sfDialogFolder || queryEditor || checkboxesFolder || defaultItemsFolder || renamingId || markTarget) return;

		// Modifier keys should not trigger a bind by themselves
		if (['Control', 'Meta', 'Alt', 'Shift', 'CapsLock'].includes(e.key)) return;

		let modifiers = [];
		if (e.ctrlKey) modifiers.push('Ctrl');
		if (e.metaKey) modifiers.push('Meta');
		if (e.altKey) modifiers.push('Alt');
		if (e.shiftKey) modifiers.push('Shift');

		let keyName = e.key;
		if (keyName === ' ') keyName = 'Space';
		else if (keyName === 'Escape') keyName = 'Esc';
		else if (keyName === 'ArrowUp') keyName = 'Up';
		else if (keyName === 'ArrowDown') keyName = 'Down';
		else if (keyName === 'ArrowLeft') keyName = 'Left';
		else if (keyName === 'ArrowRight') keyName = 'Right';
		
		const combo = [...modifiers, keyName].join('+');
		const curFolderKey = currentFolderId || 'root';

		if (combo === settings.keybindings?.['upOneLevel']) {
			e.preventDefault();
			if (showQuickAdd) {
				showQuickAdd = false;
			} else if (openSheetId) {
				openSheetId = null;
			} else if (openListId) {
				openListId = null;
				openItemId = null;
			} else if (breadcrumb.length > 1) {
				breadcrumb = breadcrumb.slice(0, -1);
			}
		} else if (!openListId && !openSheetId && (combo === settings.keybindings?.['up'] || combo === settings.keybindings?.['down'])) {
			if (viewableItems.length === 0) return;
			e.preventDefault();
			const dir = combo === settings.keybindings?.['up'] ? -1 : 1;
			let nextIdx = activeCursorIndex + dir;
			if (nextIdx < 0) nextIdx = viewableItems.length - 1;
			if (nextIdx >= viewableItems.length) nextIdx = 0;
			
			const nextId = viewableItems[nextIdx].id;
			cursorMemory[curFolderKey] = nextId;

			// Scroll into view
			import('svelte').then(({ tick }) => {
				tick().then(() => {
					document.getElementById('row-' + nextId)?.scrollIntoView({ block: 'nearest' });
				});
			});
		} else if (!openListId && !openSheetId && combo === settings.keybindings?.['open']) {
			if (activeCursorIndex >= 0 && activeCursorIndex < viewableItems.length) {
				e.preventDefault();
				const item = viewableItems[activeCursorIndex];
				if (item.type === 'folder') {
					breadcrumb = [...breadcrumb, item.id];
				} else if (item.type === 'list' && item.original.type !== 'divider') {
					openListId = item.id;
				} else if (item.type === 'sheet') {
					openSheetId = item.id;
				}
			}
		}
	}

	// ── Search ────────────────────────────────────────────────────────────────────
	// Older versions kept saved searches in this browser only. Once local data has
	// loaded, move them into the synced document and forget the browser copy.
	$effect(() => {
		if (!idbSynced.done || commitState.isHistorical) return;
		untrack(() => {
			if (workspace.active !== 'default' || settings.savedSearches.length === 0) return;
			try {
				mergeSavedSearches(settings.savedSearches);
				updateSettings({ savedSearches: [] });
			} catch (error) {
				console.error('Could not move saved searches into synced data', error);
			}
		});
	});
	type SearchOptions = { mode: SearchMode; uncheckedOnly: boolean; includeUnfinishedListItems: boolean; excludeLists: boolean; grouping: SearchGrouping };
	let showSearch = $state(false);
	let showSavedSearches = $state(false);
	let searchQuery = $state('');
	let searchOptions = $state<SearchOptions>({ mode: 'phrase', uncheckedOnly: false, includeUnfinishedListItems: false, excludeLists: false, grouping: 'none' });
	let searchInputEl = $state<HTMLInputElement | null>(null);
	let searchToRestore = $state<({ query: string } & SearchOptions) | null>(null);

	// ── Quick Add ────────────────────────────────────────────────────────────────
	let showQuickAdd = $state(false);
	let quickAddValue = $state('');
	let quickAddIsNote = $state(false);
	let quickAddInputEl = $state<HTMLTextAreaElement | null>(null);
	let quickAddTagSuggestions = $state<string[]>([]);
	let quickAddToast = $state<{ message: string; isError?: boolean } | null>(null);
	let quickAddToastTimer: ReturnType<typeof setTimeout> | null = null;

	// ── Live data (re-read on every Yjs change) ─────────────────────────────────
	// docState.version increments on every Yjs update, making these $derived re-run.
	const listWikiPages = $derived.by(() => {
		void docState.version;
		try {
			return new Set<string>(getDoc().getMap('wiki').keys());
		} catch {
			return new Set<string>();
		}
	});
	let allFolders = $derived.by(() => {
		if (!idbSynced.done) return [];
		const t0 = performance.now();
		void docState.version; // track version
		try { 
			const res = readFolders(); 
			console.log(`[Perf] readFolders took ${Math.round(performance.now() - t0)}ms`);
			return res;
		} catch { return []; }
	});
	
	let allLists = $derived.by(() => {
		if (!idbSynced.done) return [];
		const t0 = performance.now();
		void docState.version;
		try { 
			const res = readLists(); 
			console.log(`[Perf] readLists took ${Math.round(performance.now() - t0)}ms`);
			return res;
		} catch { return []; }
	});

	let allItemsAll = $derived.by(() => {
		if (!idbSynced.done) return [];
		const t0 = performance.now();
		void docState.version;
		try { 
			const res = readAllItems(); 
			console.log(`[Perf] readAllItems took ${Math.round(performance.now() - t0)}ms`);
			return res;
		} catch { return [] as Item[]; }
	});
	let allItems = $derived.by(() => {
		if (!showSearch) return [] as Item[];
		return allItemsAll;
	});
	let allPinnedItems = $derived.by(() => {
		try {
			const activeLists = new Set(allLists.filter((l) => !isListEffectivelyArchived(l, allFolders)).map((l) => l.id));
			return allItemsAll.filter((i) => i.pinned && activeLists.has(i.listId));
		} catch { return [] as Item[]; }
	});

	// ── Search results ────────────────────────────────────────────────────────────
	type SearchResult =
		| { kind: 'folder'; data: Folder; path: string }
		| { kind: 'list'; data: ListMeta; path: string }
		| { kind: 'list-folder'; data: ListFolder; listData: ListMeta; path: string }
		| { kind: 'item'; data: Item; listData: ListMeta; path: string };
	let allListFolders = $derived.by(() => {
		if (!showSearch || !idbSynced.done) return [] as ListFolder[];
		void docState.version;
		try { return readListFolders(); } catch { return [] as ListFolder[]; }
	});
	const allListFoldersById = $derived(new Map(allListFolders.map((folder) => [folder.id, folder])));
	/** A list name followed by the path of folders inside it. */
	function listLocation(list: ListMeta, listFolderId: string | null | undefined): string {
		const inside = listFolderPathLabel(allListFoldersById, listFolderId);
		return inside ? `${list.name} › ${inside}` : list.name;
	}
	let searchResults = $derived.by((): SearchResult[] => {
		const matches = createSearchMatcher(searchQuery, searchOptions.mode);
		if (!matches) return [];
		const results: SearchResult[] = [];
		for (const folder of allFolders) {
			if (matches(folder.name))
				results.push({ kind: 'folder', data: folder, path: folderPath(folder) });
		}
		const listsById = new Map<string, ListMeta>();
		const matchingListIds = new Set<string>();
		for (const list of allLists) {
			if (searchOptions.uncheckedOnly && list.done) continue;
			listsById.set(list.id, list);
			if (!matches(list.name)) continue;
			if (!searchOptions.excludeLists) results.push({ kind: 'list', data: list, path: listPath(list) });
			if (searchOptions.includeUnfinishedListItems && !list.done) matchingListIds.add(list.id);
		}
		for (const folder of allListFolders) {
			const list = listsById.get(folder.listId);
			if (list && matches(folder.name)) results.push({ kind: 'list-folder', data: folder, listData: list, path: listLocation(list, folder.parentId) });
		}
		for (const item of allItems) {
			const list = listsById.get(item.listId);
			if (!list) continue;
			const matchesName = matches(item.name);
			if (!matchesName && !matchingListIds.has(list.id)) continue;
			if (searchOptions.uncheckedOnly || !matchesName) {
				const folder = allFolders.find(f => f.id === list.folderId);
				if (isItemDone(item, folder)) continue;
			}
			results.push({ kind: 'item', data: item, listData: list, path: listLocation(list, item.listFolderId) });
		}
		// Sort by createdAt descending (newest first); nulls go last
		results.sort((a, b) => {
			const aDate = a.data.createdAt;
			const bDate = b.data.createdAt;
			if (!aDate && !bDate) return 0;
			if (!aDate) return 1;
			if (!bDate) return -1;
			// ISO strings are lexicographically sortable; use > / < for locale-agnostic comparison
			return bDate > aDate ? 1 : bDate < aDate ? -1 : 0;
		});
		return results;
	});
	// Saved searches can group results by the terms each one matches.
	const searchGroups = $derived.by((): SearchGroup<SearchResult>[] | null => {
		const grouping = searchOptions.grouping;
		if (grouping === 'none' || searchOptions.mode === 'phrase') return null;
		const terms = searchTerms(searchQuery, searchOptions.mode);
		const listTerms = new Map<string, number[]>();
		const termsOf = (result: SearchResult): number[] => {
			const own = matchedTermIndexes(result.data.name, terms);
			if (result.kind !== 'item' || !searchOptions.includeUnfinishedListItems || result.listData.done) return own;
			// Items from a matching list also carry the terms their list matched.
			let inherited = listTerms.get(result.listData.id);
			if (!inherited) listTerms.set(result.listData.id, inherited = matchedTermIndexes(result.listData.name, terms));
			return [...own, ...inherited];
		};
		return groupSearchResults(searchResults, terms, termsOf, grouping);
	});

	// Grouped results can fill the screen; leaving search or grouping turns it off.
	let searchFullScreenWanted = $state(false);
	const searchFullScreen = $derived(searchFullScreenWanted && showSearch && !!searchQuery.trim() && searchGroups !== null);
	$effect(() => { if (!showSearch) searchFullScreenWanted = false; });
	let rootFilterView = $state<'all' | 'unchecked' | 'checked'>('all');
	let filterView = $derived<'all' | 'unchecked' | 'checked'>(
		currentFolderId && currentFolderId !== ARCHIVE_ID 
			? (allFolders.find(f => f.id === currentFolderId)?.filterView ?? 'all') 
			: rootFilterView
	);

	function cycleFilter() {
		if (commitState.isHistorical) return;
		const next = filterView === 'all' ? 'unchecked' : filterView === 'unchecked' ? 'checked' : 'all';
		if (currentFolderId && currentFolderId !== ARCHIVE_ID) {
			updateFolder(currentFolderId, { filterView: next });
		} else {
			rootFilterView = next;
		}
	}

	// True whenever ARCHIVE_ID is anywhere in the breadcrumb (including as currentFolderId)
	let isInArchiveView = $derived(breadcrumb.includes(ARCHIVE_ID));

	// Set of non-archived folder IDs that are ancestors of archived content.
	// These are shown in the archive view as "path-through" folders so the user
	// can navigate down to the archived lists/folders inside them.
	let pathThroughFolderIds = $derived.by(() => {
		const result = new Set<string>();
		// Walk up from each archived list's folder chain
		for (const list of allLists) {
			if (!list.archived) continue;
			let fid: string | null = list.folderId;
			while (fid !== null) {
				if (result.has(fid)) break;
				const folder = allFolders.find((f) => f.id === fid);
				if (!folder) break;
				if (folder.archived) break; // stop at archived folders — they show as their own item
				result.add(fid);
				fid = folder.parentId;
			}
		}
		// Walk up from each archived folder's parent chain
		for (const folder of allFolders) {
			if (!folder.archived) continue;
			let fid: string | null = folder.parentId;
			while (fid !== null) {
				if (result.has(fid)) break;
				const parent = allFolders.find((f) => f.id === fid);
				if (!parent) break;
				if (parent.archived) break;
				result.add(fid);
				fid = parent.parentId;
			}
		}
		return result;
	});

	// True when the current folder is itself (or inherits) archived status.
	// False when it's a path-through non-archived folder shown in the archive view.
	let isCurrentFolderEffectivelyArchived = $derived(
		currentFolderId !== null &&
		currentFolderId !== ARCHIVE_ID &&
		isFolderEffectivelyArchived(currentFolderId, allFolders)
	);

	let childFolders = $derived(
		(currentFolderId === ARCHIVE_ID
			// Archive root: tops of archived subtrees (archived folder whose parent is not archived),
			// plus root-level path-through folders that lead to archived content.
			? allFolders
					.filter((f) =>
						(f.archived && (f.parentId === null || !isFolderEffectivelyArchived(f.parentId, allFolders)))
						|| (f.parentId === null && pathThroughFolderIds.has(f.id))
					)
					.sort((a, b) => a.order - b.order)
			: isInArchiveView
			? (isCurrentFolderEffectivelyArchived
				// Inside an explicitly archived folder: show all children
				? allFolders
						.filter((f) => f.parentId === currentFolderId)
						.sort((a, b) => a.order - b.order)
				// Inside a path-through folder: only archived children + path-through children
				: allFolders
						.filter((f) => f.parentId === currentFolderId &&
							(isFolderEffectivelyArchived(f.id, allFolders) || pathThroughFolderIds.has(f.id)))
						.sort((a, b) => a.order - b.order)
			)
			// Normal view: exclude effectively-archived, then apply tag filter
			: allFolders
					.filter((f) => f.parentId === currentFolderId && !isFolderEffectivelyArchived(f.id, allFolders) && (!activeTagFilter || extractTags(f.name).includes(activeTagFilter)))
					.sort((a, b) => a.order - b.order)
		).filter(f => filterView === 'all' ? true : filterView === 'unchecked' ? !f.done : f.done)
	);
	let childLists = $derived(
		(currentFolderId === ARCHIVE_ID
			// Archive root: only orphaned archived lists (whose folder has been deleted)
			? allLists
					.filter((l) => l.archived && !allFolders.some((f) => f.id === l.folderId))
					.sort((a, b) => a.order - b.order)
			: isInArchiveView
			? (isCurrentFolderEffectivelyArchived
				// Inside an explicitly archived folder: show all lists
				? allLists
						.filter((l) => l.folderId === currentFolderId)
						.sort((a, b) => a.order - b.order)
				// Inside a path-through folder: show only archived lists
				: allLists
						.filter((l) => l.folderId === currentFolderId && l.archived)
						.sort((a, b) => a.order - b.order)
			)
			// Normal view: exclude effectively-archived, then apply tag filter
			: allLists
					.filter((l) => l.folderId === currentFolderId && !isListEffectivelyArchived(l, allFolders) && (!activeTagFilter || extractTags(l.name).includes(activeTagFilter)))
					.sort((a, b) => a.order - b.order)
		).filter(l => filterView === 'all' ? true : filterView === 'unchecked' ? !l.done : l.done)
	);
	let hasArchived = $derived(
		allFolders.some((f) => f.archived) || allLists.some((l) => l.archived)
	);
	const allListsInTreeOrder = $derived(readListsInTreeOrder(allFolders, allLists));
	// When the opened list is in a "localNav" folder, navigate within that folder instead of globally
	const navOrderedLists = $derived.by(() => {
		if (!openListId) return allListsInTreeOrder;
		const openList = allLists.find((l) => l.id === openListId);
		if (!openList) return allListsInTreeOrder;
		const folder = allFolders.find((f) => f.id === openList.folderId);
		if (!folder?.localNav) return allListsInTreeOrder;
		// Return all non-archived lists in the same folder, sorted by order
		return allLists
			.filter((l) => l.folderId === openList.folderId && !isListEffectivelyArchived(l, allFolders))
			.sort((a, b) => a.order - b.order);
	});
	let currentFolderColor = $derived(
		allFolders.find((f) => f.id === currentFolderId)?.color ?? '#6366f1'
	);
	// Whether the current folder renders sub-folders above lists (default true)
	const currentFolderFoldersFirst = $derived(
		currentFolderId === null
			? true
			: (allFolders.find((f) => f.id === currentFolderId)?.foldersFirst ?? true)
	);
	// Returns true if a folder has at least one visible child folder AND one visible child list
	function folderHasBothKinds(folderId: string): boolean {
		const hasKids = allFolders.some((f) => f.parentId === folderId && !isFolderEffectivelyArchived(f.id, allFolders));
		const hasLists = allLists.some((l) => l.folderId === folderId && !isListEffectivelyArchived(l, allFolders));
		return hasKids && hasLists;
	}

	// ── Spreadsheets ─────────────────────────────────────────────────────────────
	let allSheets = $derived.by(() => {
		void docState.version;
		try { return readSheets(); } catch { return []; }
	});
	let childSheets = $derived(
		!isInArchiveView && currentFolderId !== ARCHIVE_ID
			? allSheets.filter((s) => s.folderId === (currentFolderId ?? null)).sort((a, b) => a.order - b.order)
			: []
	);

	let currentFolderData = $derived(currentFolderId ? allFolders.find(f => f.id === currentFolderId) : null);

	type ViewableItem =
		| { type: 'folder'; id: string; original: Folder }
		| { type: 'list'; id: string; original: ListMeta }
		| { type: 'sheet'; id: string; original: SheetMeta };
	let viewableItems = $derived.by((): ViewableItem[] => {
		const folders = childFolders.map(f => ({ type: 'folder' as const, id: f.id, original: f }));
		const lists = childLists.map(l => ({ type: 'list' as const, id: l.id, original: l }));
		const sheets = childSheets.map(s => ({ type: 'sheet' as const, id: s.id, original: s }));
		const mixedItems = [...folders, ...lists].sort((a, b) => a.original.order - b.original.order);
		return [...mixedItems, ...sheets];
	});

	let activeCursorId = $derived(cursorMemory[currentFolderId || 'root'] || null);
	let activeCursorIndex = $derived(activeCursorId ? viewableItems.findIndex(i => i.id === activeCursorId) : -1);
	let openSheetId = $state<string | null>(null);

	// ── Favourites ───────────────────────────────────────────────────────────────────────
	let favouriteFolderId = $state<string | null>(null);
	const favouriteItems = $derived.by(() => {
		void docState.version;
		return buildFavouriteEntries(allFolders, allLists, readFavouriteFolders());
	});

	// ── Tags ──────────────────────────────────────────────────────────────────────
	// Scoped to the current folder's direct visible children (pre-filter) so that
	// the chips bar always reflects what's actually in view — and tags don't
	// disappear from the bar when the active filter reduces results to zero.
	let allTags = $derived.by(() => {
		void docState.version;
		const set = new Set<string>();
		try {
			const folderScope = allFolders.filter(
				(f) => f.parentId === currentFolderId && !isFolderEffectivelyArchived(f.id, allFolders)
			);
			const listScope = allLists.filter(
				(l) => l.folderId === currentFolderId && !isListEffectivelyArchived(l, allFolders)
			);
			for (const f of folderScope) extractTags(f.name).forEach((t) => set.add(t));
			for (const l of listScope) extractTags(l.name).forEach((t) => set.add(t));
		} catch { /* ignore */ }
		return [...set].sort();
	});

	// Global tags from all items, lists, and folders (used for Quick Add autocomplete)
	let allGlobalTags = $derived.by(() => {
		void docState.version;
		const set = new Set<string>();
		try {
			for (const item of allItemsAll) extractTags(item.name).forEach((t) => set.add(t));
			for (const list of allLists) extractTags(list.name).forEach((t) => set.add(t));
			for (const folder of allFolders) extractTags(folder.name).forEach((t) => set.add(t));
		} catch { /* ignore */ }
		return [...set].sort();
	});
	let activeTagFilter = $state<string | null>(null);

	function listPath(list: ListMeta): string {
		const parts: string[] = [];
		const visited = new Set<string>();
		let fid: string | null = list.folderId;
		while (fid !== null) {
			if (visited.has(fid)) break; // guard against cyclic parentId
			visited.add(fid);
			const f = allFolders.find((x) => x.id === fid);
			if (!f) break;
			parts.unshift(f.name);
			fid = f.parentId;
		}
		parts.push(list.name);
		return parts.join(' › ');
	}

	function folderPath(folder: Folder): string {
		const parts: string[] = [];
		const visited = new Set<string>();
		let fid: string | null = folder.parentId;
		while (fid !== null) {
			if (visited.has(fid)) break;
			visited.add(fid);
			const f = allFolders.find((x) => x.id === fid);
			if (!f) break;
			parts.unshift(f.name);
			fid = f.parentId;
		}
		parts.push(folder.name);
		return parts.join(' › ');
	}

	/** Returns the ordered list of ancestor IDs (root-first) for a folder. */
	function ancestorIds(folder: Folder): string[] {
		const ids: string[] = [];
		const visited = new Set<string>();
		let fid: string | null = folder.parentId;
		while (fid !== null) {
			if (visited.has(fid)) break;
			visited.add(fid);
			ids.unshift(fid);
			const f = allFolders.find((x) => x.id === fid);
			if (!f) break;
			fid = f.parentId;
		}
		return ids;
	}

	// ── Guard: trim breadcrumb if a folder in it was deleted (e.g. by a peer) ───
	$effect(() => {
		// allFolders is a reactive dependency; re-run whenever folders change.
		const ids = new Set(allFolders.map((f) => f.id));
		// Only trim stale navigation state after Yjs has loaded data from IndexedDB.
		// Before the first update (version === 0) allFolders/allLists are empty and
		// the IDs from the URL hash would be incorrectly treated as deleted.
		if (docState.version > 0) {
			// Find the deepest breadcrumb entry that still exists (null = root, ARCHIVE_ID = virtual — always valid)
			// In archive view, also trim entries that are no longer archived or path-through.
			const lastValid = breadcrumb.findLastIndex((id) => {
				if (id === null || id === ARCHIVE_ID) return true;
				if (!ids.has(id)) return false;
				// If in archive view, a real folder must still be archived or a path-through
				if (breadcrumb.includes(ARCHIVE_ID)) {
					return isFolderEffectivelyArchived(id, allFolders) || pathThroughFolderIds.has(id);
				}
				return true;
			});
			if (lastValid < breadcrumb.length - 1) {
				breadcrumb = breadcrumb.slice(0, lastValid + 1);
			}
			// Close list screen if the open list has been deleted by a peer
			if (openListId !== null && !allLists.some((l) => l.id === openListId)) {
				openListId = null;
			}
			// Close spreadsheet if deleted by a peer
			if (openSheetId !== null && !allSheets.some((s) => s.id === openSheetId)) {
				openSheetId = null;
			}
		}
		// Clear rename state if the target was deleted by a peer
		if (renamingId !== null) {
			const exists = renameTarget === 'folder'
				? allFolders.some((folder) => folder.id === renamingId)
				: renameTarget === 'list'
				? allLists.some((list) => list.id === renamingId)
				: allSheets.some((sheet) => sheet.id === renamingId);
			if (!exists) renamingId = null;
		}
		// Clear info dialog if the target was deleted by a peer
		if (infoTarget !== null) {
			const exists = infoTarget.kind === 'folder'
				? allFolders.some((f) => f.id === infoTarget!.data.id)
				: infoTarget.kind === 'list'
				? allLists.some((l) => l.id === infoTarget!.data.id)
				: allSheets.some((s) => s.id === infoTarget!.data.id);
			if (!exists) infoTarget = null;
		}
		// Clear stale tag if the tagged item was deleted by a peer
		if (taggedFolderId !== null && !allFolders.some((f) => f.id === taggedFolderId)) taggedFolderId = null;
		if (taggedListId !== null && !allLists.some((l) => l.id === taggedListId)) taggedListId = null;
		if (markTarget !== null && !allLists.some((list) => list.id === markTarget!.id)) markTarget = null;
	});

	// ── Breadcrumb label ────────────────────────────────────────────────────────
	function folderName(id: string | null): string {
		if (id === null) return 'Home';		if (id === ARCHIVE_ID) return 'Archived';		return allFolders.find((f) => f.id === id)?.name ?? '…';
	}

	function navigateBreadcrumb(index: number) {
		if (index === 0 && showSearch) rememberSearch();
		breadcrumb = breadcrumb.slice(0, index + 1);
	}

	let breadcrumbItems = $derived(breadcrumb.map((id, index) => ({
		label: folderName(id),
		home: index === 0,
		onNavigate: index < breadcrumb.length - 1 || (index === 0 && showSearch)
			? () => navigateBreadcrumb(index) : undefined,
		href: buildHash(breadcrumb.slice(0, index + 1), null)
	})));

	// ── Create folder ────────────────────────────────────────────────────────────
	let newFolderName = $state('');
	let newFolderColor = $state('#6366f1');
	let showNewFolder = $state(false);

	function submitNewFolder() {
		if (commitState.isHistorical || !newFolderName.trim()) return;
		createFolder(newFolderName.trim(), currentFolderId, newFolderColor, settings.addListPosition);
		newFolderName = '';
		newFolderColor = '#6366f1';
		showNewFolder = false;
	}

	// ── Create list ──────────────────────────────────────────────────────────────
	let newListName = $state('');
	let newListType = $state<'plain' | 'priced' | 'divider'>('plain');
	let newListColor = $state('#6366f1');
	let showNewList = $state(false);
	let newListDateMode = $state<'default' | 'offset' | 'custom'>('default');
	let newListDateOffset = $state(0);
	let newListCustomDate = $state('');
	let showCustomDatePicker = $state(false);

	function resetNewListDate() {
		newListDateMode = 'default';
		newListDateOffset = 0;
		newListCustomDate = '';
		showCustomDatePicker = false;
	}

	function openNewList() {
		if (commitState.isHistorical) return;
		newListColor = currentFolderColor;
		newListType = 'plain';
		resetNewListDate();
		showNewList = true;
	}

	function submitNewList() {
		if (commitState.isHistorical) return;
		let isFutureList = false;
		if (newListDateMode === 'offset' && newListDateOffset > 0) isFutureList = true;
		if (newListDateMode === 'custom' && newListCustomDate) {
			const d = new Date(newListCustomDate);
			const today = new Date();
			today.setHours(0,0,0,0);
			if (d > today) isFutureList = true;
		}

		let name = newListName.trim();
		if (!name) {
			if (newListType === 'divider') {
				name = '↑ future days | previous days ↓';
			} else if (newListDateMode === 'offset') {
				const d = new Date();
				d.setDate(d.getDate() + newListDateOffset);
				name = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' });
			} else if (newListDateMode === 'custom' && newListCustomDate) {
				const [y, m, day] = newListCustomDate.split('-');
				name = `${day}/${m}/${y.slice(2)}`;
			} else {
				name = new Date().toLocaleString('en-GB', {
					day: '2-digit',
					month: '2-digit',
					year: '2-digit',
					hour: '2-digit',
					minute: '2-digit'
				});
			}
		}
		if (currentFolderId === null) {
			return;
		}
		createList(name, currentFolderId, newListType, newListColor, settings.addListPosition, isFutureList);
		newListName = '';
		newListType = 'plain';
		newListColor = '#6366f1';
		resetNewListDate();
		showNewList = false;
	}

	// ── Delete confirmation ──────────────────────────────────────────────────────
	let confirmMsg = $state('');
	let confirmAction = $state<(() => void) | null>(null);

	function askDelete(msg: string, action: () => void) {
		if (commitState.isHistorical) return;
		confirmMsg = msg;
		confirmAction = () => { if (!commitState.isHistorical) action(); };
	}

	// ── Info dialog ────────────────────────────────────────────────────────────
	type InfoTarget = { kind: 'folder'; data: Folder } | { kind: 'list'; data: ListMeta } | { kind: 'sheet'; data: SheetMeta };
	let infoTarget = $state<InfoTarget | null>(null);

	// Destination registers are local to the user/device, outside the shared document.
	let markTarget = $state<ListMeta | null>(null);
	let markName = $state(DEFAULT_MARK_NAME);
	let markError = $state('');
	let markFeedback = $state('');
	let markNameInputEl = $state<HTMLInputElement | null>(null);

	$effect(() => {
		if (!markFeedback) return;
		const timer = setTimeout(() => { markFeedback = ''; }, 3000);
		return () => clearTimeout(timer);
	});

	function startNamedMark(list: ListMeta) {
		if (commitState.isHistorical || !allLists.some((entry) => entry.id === list.id)) return;
		markTarget = list;
		markName = DEFAULT_MARK_NAME;
		markError = '';
		tick().then(() => { markNameInputEl?.focus(); markNameInputEl?.select(); });
	}

	function markListDestination(list: ListMeta, name = DEFAULT_MARK_NAME) {
		if (commitState.isHistorical) return;
		const liveList = allLists.find((entry) => entry.id === list.id);
		if (!liveList || !name.trim()) return;
		try {
			setDestinationMark(name, { kind: 'list', id: list.id });
			markTarget = null;
			markError = '';
			markFeedback = `Marked "${liveList.name}" as "${name.trim()}".`;
		} catch {
			markTarget = liveList;
			markName = name;
			markError = 'Could not save the mark on this device. Please try again.';
		}
	}

	function submitNamedMark() {
		if (markTarget) markListDestination(markTarget, markName);
	}

	function fmtDate(iso: string | null | undefined): string {
		if (!iso) return 'Unknown';
		return new Date(iso).toLocaleString(undefined, {
			day: 'numeric', month: 'short', year: 'numeric',
			hour: '2-digit', minute: '2-digit'
		});
	}

	// ── Rename ───────────────────────────────────────────────────────────────────
	let renamingId = $state<string | null>(null);
	let renameValue = $state('');
	let renameColor = $state('#6366f1');
	let renameColorChildren = $state(false);
	let renameTarget = $state<'folder' | 'list' | 'sheet'>('folder');

	function startRename(id: string, current: string, target: 'folder' | 'list' | 'sheet', color = '#6366f1') {
		if (commitState.isHistorical) return;
		renamingId = id;
		renameValue = current;
		renameColor = color;
		renameColorChildren = false;
		renameTarget = target;
	}

	function submitRename() {
		if (commitState.isHistorical) return;
		if (renamingId && renameValue.trim()) {
			if (renameTarget === 'folder') updateFolder(renamingId, { name: renameValue.trim(), color: renameColor }, { colorChildren: renameColorChildren });
			else if (renameTarget === 'list') updateList(renamingId, { name: renameValue.trim(), color: renameColor });
			else if (renameTarget === 'sheet') updateSheet(renamingId, { name: renameValue.trim() });
		}
		// Always close the rename input, even if empty (discard)
		renamingId = null;
	}

	// ── Move (tag-then-drop model) ───────────────────────────────────────────
	// "Tag" marks an item for moving. Any folder row then shows "Move Tagged Here".
	let taggedListId = $state<string | null>(null);
	let taggedFolderId = $state<string | null>(null);
	let hasTag = $derived(taggedListId !== null || taggedFolderId !== null);

	function tagFolder(id: string) { if (!commitState.isHistorical) { taggedFolderId = id; taggedListId = null; } }
	function tagList(id: string) { if (!commitState.isHistorical) { taggedListId = id; taggedFolderId = null; } }
	function clearTag() { taggedFolderId = null; taggedListId = null; }

	function writeClipboard(text: string) {
		navigator.clipboard.writeText(text).catch(() => {
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
			document.body.appendChild(ta);
			ta.select();
			try { document.execCommand('copy'); } catch { /* ignore */ }
			document.body.removeChild(ta);
		});
	}

	function moveTaggedTo(targetFolderId: string | null) {
		if (commitState.isHistorical) return;
		const siblings = [
			...readFolders().filter((folder) => folder.parentId === targetFolderId && folder.id !== taggedFolderId),
			...readLists().filter((list) => list.folderId === targetFolderId && list.id !== taggedListId)
		];
		const order = getInsertionOrder(siblings, settings.addListPosition);
		if (taggedFolderId) {
			if (targetFolderId !== null && isDescendant(taggedFolderId, targetFolderId)) {
				alert('Cannot move a folder into one of its own sub-folders.');
				return;
			}
			if (targetFolderId !== null && isFolderEffectivelyArchived(targetFolderId, allFolders)) {
				alert('Cannot move a folder into an archived folder.');
				return;
			}
			updateFolder(taggedFolderId, { parentId: targetFolderId, order });
		} else if (taggedListId) {
			if (targetFolderId === null) return; // lists must live in a folder
			if (isFolderEffectivelyArchived(targetFolderId, allFolders)) {
				alert('Cannot move a list into an archived folder.');
				return;
			}
			updateList(taggedListId, { folderId: targetFolderId, order });
		}
		clearTag();
	}

	// ── Touch drag reorder ────────────────────────────────────────────────────────
	// HTML5 drag doesn't work on iOS — use touch events instead.
	// Only mixed folder/list rows have drag handles; sheets are not draggable.
	type DragKind = 'mixed';
	let touchDragKind = $state<DragKind | null>(null);
	let touchDragFrom = $state<number | null>(null);
	let touchDragOver = $state<number | null>(null);

	function startDrag(e: PointerEvent, kind: DragKind, index: number) {
		if (commitState.isHistorical || currentFolderId === ARCHIVE_ID) return;
		e.stopPropagation();
		// Close any open tag so drag and move can't conflict
		clearTag();
		touchDragKind = kind;
		touchDragFrom = index;
		touchDragOver = index;
	}

	$effect(() => {
		if (touchDragFrom === null) return;
		const kind = touchDragKind;
		const sourceFolderId = currentFolderId;
		function onMove(e: PointerEvent) {
			e.preventDefault();
			const el = document.elementFromPoint(e.clientX, e.clientY);
			const row = el?.closest('[data-drag-kind]') as HTMLElement | null;
			if (row?.dataset.dragKind === kind && row.dataset.dragIndex !== undefined) {
				touchDragOver = parseInt(row.dataset.dragIndex, 10);
			}
		}
		function onEnd() {
			if (!commitState.isHistorical && sourceFolderId === currentFolderId && currentFolderId !== ARCHIVE_ID && kind === 'mixed' && touchDragFrom !== null && touchDragOver !== null && touchDragFrom !== touchDragOver) {
				const mixedItems = viewableItems
					.filter(i => i.type === 'folder' || i.type === 'list')
					.map(i => ({ id: i.id, type: i.type }));
				reorderMixedItems(sourceFolderId, touchDragFrom, touchDragOver, mixedItems);
			}
			onCancel();
		}
		function onCancel() {
			touchDragKind = null;
			touchDragFrom = null;
			touchDragOver = null;
		}
		document.addEventListener('pointermove', onMove, { passive: false });
		document.addEventListener('pointerup', onEnd, { once: true });
		document.addEventListener('pointercancel', onCancel, { once: true });
		return () => {
			document.removeEventListener('pointermove', onMove);
			document.removeEventListener('pointerup', onEnd);
			document.removeEventListener('pointercancel', onCancel);
		};
	});

	// ── First-launch guard ───────────────────────────────────────────────────────
	let awaitingInitialSync = $derived(idbSynced.done && !workspace.createdHere && !syncState.hasServerState && allFolders.length === 0 && allLists.length === 0 && allItemsAll.length === 0 && !commitState.isHistorical);
	let showFirstLaunch = $derived(idbSynced.done && (syncState.hasServerState || workspace.createdHere) && allFolders.length === 0 && !showNewFolder && !commitState.isHistorical);
	let initialSyncMessage = $derived(
		auth.needsLogin ? 'Sign in again in Settings to load your data.' :
		syncState.error ? 'Could not load your data. Check the connection and try Sync now in Settings.' :
		!syncState.automatic ? 'No data is saved on this device yet. Use Sync now in Settings to load your account.' :
		syncState.status === 'offline' ? 'No data is saved on this device yet. Reconnect to load your account.' :
		'Loading your data from the server…'
	);

	function formatDownloadBytes(bytes: number) {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	// ── Quick Add actions ─────────────────────────────────────────────────────────
	function toggleQuickAdd() {
		if (commitState.isHistorical) return;
		if (!showQuickAdd) {
			showQuickAdd = true;
			showSearch = false;
			quickAddValue = '';
			quickAddIsNote = false;
			tick().then(() => {
				resizeQuickAdd();
				quickAddInputEl?.focus();
			});
		} else {
			showQuickAdd = false;
			quickAddTagSuggestions = [];
		}
	}

	function resizeQuickAdd() {
		if (!quickAddInputEl) return;
		quickAddInputEl.style.height = 'auto';
		quickAddInputEl.style.height = quickAddInputEl.scrollHeight + 'px';
	}

	$effect(() => {
		void quickAddValue;
		tick().then(resizeQuickAdd);
	});

	function focusQuickAddInput() {
		tick().then(() => quickAddInputEl?.focus());
	}

	function updateQuickAddTagSuggestions() {
		if (!quickAddInputEl) { quickAddTagSuggestions = []; return; }
		const pos = quickAddInputEl.selectionStart ?? 0;
		const before = quickAddValue.slice(0, pos);
		const m = before.match(/#(\w*)$/);
		if (m) {
			const prefix = m[1].toLowerCase();
			quickAddTagSuggestions = allGlobalTags.filter((t) => t.startsWith(prefix) && t !== prefix).slice(0, 6);
		} else {
			quickAddTagSuggestions = [];
		}
	}

	function applyQuickAddTagSuggestion(tag: string) {
		if (!quickAddInputEl) return;
		const pos = quickAddInputEl.selectionStart ?? quickAddValue.length;
		const before = quickAddValue.slice(0, pos);
		const after = quickAddValue.slice(pos);
		const newBefore = before.replace(/#\w*$/, '#' + tag);
		quickAddValue = newBefore + after;
		quickAddTagSuggestions = [];
		tick().then(() => {
			if (quickAddInputEl) {
				quickAddInputEl.selectionStart = quickAddInputEl.selectionEnd = newBefore.length;
				quickAddInputEl.focus();
			}
		});
	}

	function submitQuickAdd() {
		if (commitState.isHistorical) return;
		const text = quickAddValue.trim();
		if (!text) return;

		// 1. Determine target folder
		const topLevelFolders = allFolders.filter(f => f.parentId === null && !f.archived).sort((a, b) => a.order - b.order);
		let targetFolder = topLevelFolders.find(f => f.id === settings.quickListFolderId);

		// If user hasn't set one or it was deleted, fall back to first top-level folder
		if (!targetFolder && topLevelFolders.length > 0) {
			targetFolder = topLevelFolders[0];
			updateSettings({ quickListFolderId: targetFolder.id });
		}

		// If no top-level folders exist at all, create a default top-level folder
		if (!targetFolder) {
			const newFolderId = createFolder('General', null, '#6366f1', settings.addListPosition);
			updateSettings({ quickListFolderId: newFolderId });
			const now = new Date().toISOString();
			targetFolder = {
				id: newFolderId,
				name: 'General',
				color: '#6366f1',
				parentId: null,
				order: 0,
				done: false,
				favourite: false,
				archived: false,
				archivedPrevId: null,
				archivedNextId: null,
				createdAt: now,
				updatedAt: now,
				foldersFirst: true,
				localNav: false
			};
		}

		// 2. Determine target list name
		const listName = (settings.quickListName || '').trim() || 'Quick List';

		// 3. Find or create list in target folder
		let targetList = allLists.find(
			l => l.folderId === targetFolder.id &&
				!l.archived &&
				l.type !== 'divider' &&
				l.name.trim().toLowerCase() === listName.toLowerCase()
		);

		let listId: string;
		if (targetList) {
			listId = targetList.id;
		} else {
			listId = createList(listName, targetFolder.id, 'plain', targetFolder.color || '#6366f1', settings.addListPosition);
		}

		// 4. Create item in the quick list
		createItem(listId, text, null, null, quickAddIsNote, settings.addItemPosition);

		// 5. Reset input
		quickAddValue = '';
		quickAddIsNote = false;
		quickAddTagSuggestions = [];
		tick().then(resizeQuickAdd);
		focusQuickAddInput();

		// 6. Feedback toast
		if (quickAddToastTimer) clearTimeout(quickAddToastTimer);
		quickAddToast = { message: `Added to "${listName}" in "${targetFolder.name}"` };
		quickAddToastTimer = setTimeout(() => {
			quickAddToast = null;
		}, 3000);
	}

	// ── Search actions ────────────────────────────────────────────────────────────
	function startSearch(query: string, {
		mode = 'phrase', uncheckedOnly = searchOptions.uncheckedOnly, includeUnfinishedListItems = false, excludeLists = false, grouping = 'none'
	}: Partial<SearchOptions> = {}) {
		searchQuery = query;
		searchOptions = { mode, uncheckedOnly, includeUnfinishedListItems, excludeLists, grouping: mode === 'phrase' ? 'none' : grouping };
		searchToRestore = null;
		activeTagFilter = null;
		showSearch = true;
		showQuickAdd = false;
		tick().then(() => searchInputEl?.focus());
	}

	function toggleSearch() {
		if (!showSearch) {
			startSearch(searchQuery, searchOptions);
		} else {
			showSearch = false;
			searchQuery = '';
			searchOptions = { mode: 'phrase', uncheckedOnly: false, includeUnfinishedListItems: false, excludeLists: false, grouping: 'none' };
		}
	}

	function restoreSearch() {
		if (searchToRestore) startSearch(searchToRestore.query, searchToRestore);
	}

	function rememberSearch() {
		const query = searchQuery.trim();
		searchToRestore = query ? { query, ...searchOptions } : null;
		showSearch = false;
		searchQuery = '';
		searchOptions = { mode: 'phrase', uncheckedOnly: searchOptions.uncheckedOnly, includeUnfinishedListItems: false, excludeLists: false, grouping: 'none' };
	}

	function openSearchResult(result: SearchResult) {
		rememberSearch();
		if (result.kind === 'folder') {
			const visited = new Set<string>();
			const ids: string[] = [];
			let cur: string | null = result.data.id;
			while (cur !== null) {
				if (visited.has(cur)) break;
				visited.add(cur);
				ids.unshift(cur);
				const f = allFolders.find(x => x.id === cur);
				cur = f?.parentId ?? null;
			}
			breadcrumb = [null, ...ids];
		} else if (result.kind === 'list') {
			openListId = result.data.id;
			openItemId = null;
		} else if (result.kind === 'list-folder') {
			openListAt(result.listData.id, result.data.id);
			openItemId = null;
		} else {
			openListId = result.listData.id;
			openItemId = result.data.id;
		}
	}

	// ── Smart folders (reports) ──────────────────────────────────────────────────
	let sfDialogFolder = $state<Folder | null>(null);
	let checkboxesFolder = $state<Folder | null>(null);
	let defaultItemsFolder = $state<Folder | null>(null);
	let sfNewName = $state('');
	let sfAssignError = $state('');
	let queryEditor = $state<{ name?: string; source?: string } | null>(null);
	let sfSettingsDialog = $state<HTMLDialogElement>();
	let sfSettingsName = $state('');
	let sfShowContents = $state(false);
	let sfInitialShowContents = false;
	let showReportsMenu = $state(false);

	function sfReportNames(): string[] {
		return Object.keys(getSmartFolders()).filter(name => !getReportQueries().has(name)).sort();
	}

	function createAssignedReport(folderId: string) {
		const name = sfNewName.trim();
		if (!name || commitState.isHistorical) return;
		if (getReportQueries().has(name)) {
			sfAssignError = 'That name belongs to a query report.';
			return;
		}
		assignToReport(folderId, name);
		sfNewName = '';
		sfAssignError = '';
	}

	function openQueryEditor(name?: string, source?: string) {
		showReportsMenu = false;
		queryEditor = { name, source };
	}

	function openReportSettings(reportName: string) {
		sfSettingsName = reportName;
		sfInitialShowContents = showReportContents(reportName);
		sfShowContents = sfInitialShowContents;
		sfSettingsDialog?.showModal();
	}

	function generateReport(reportName: string, mode: 'smart-folder' | 'favourites' = 'smart-folder') {
		showReportsMenu = false;
		const folderIds: string[] = mode === 'smart-folder' ? (getSmartFolders()[reportName] ?? []) : [];
		const now = new Date();
		const dateStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
		const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

		// Sort assigned folders by custom order
		const reportFolders = allFolders
			.filter((f) => !isFolderEffectivelyArchived(f.id, allFolders))
			.filter((f) => {
				if (mode === 'favourites') {
					return f.favourite || allLists.some((l) => l.folderId === f.id && l.favourite);
				}
				return folderIds.includes(f.id);
			})
			.sort((a, b) => a.order - b.order);
		const allItemsNow = readAllItems();

		// Lookup maps for resolving [[ref]] display names
		const itemById = new Map(allItemsNow.map((i) => [i.id, i]));
		const listById = new Map(allLists.map((l) => [l.id, l]));
		const folderById = new Map(allFolders.map((f) => [f.id, f]));
		function resolveRef(type: string, id: string): string {
			if (type === 'list-ref') return listById.get(id)?.name ?? '…';
			if (type === 'folder-ref') return folderById.get(id)?.name ?? '…';
			if (type === 'wiki-ref') {
				try {
					const p = readWikiPage(getDoc(), id);
					return p ? `📖 ${p.title}` : `📖 ${id}`;
				} catch {
					return `📖 ${id}`;
				}
			}
			return itemById.get(id)?.name ?? '…';
		}

		// Build structured data for both HTML and plain-text
		type ItemEntry = { id: string; name: string; date: string; isNote: boolean; done: boolean; children: ItemEntry[] };
		type ListBlock = { listName: string; listId: string; items: ItemEntry[] };
		type FolderBlock = { folderName: string; folderId: string; parentId: string | null; lists: ListBlock[] };
		const folderBlocks: FolderBlock[] = [];

		function buildItemTree(allListItems: Item[], parentId: string | null, folder: Folder | null): ItemEntry[] {
			return allListItems
				.filter(
					(i) =>
						(i.parentId ?? null) === parentId &&
						!i.heading &&
						(!isItemDone(i, folder) || i.note)
				)
				.sort((a, b) => a.order - b.order)
				.map((i) => ({
					id: i.id,
					name: i.name,
					date: i.createdAt
						? new Date(i.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' })
						: '',
					isNote: i.note,
					done: isItemDone(i, folder),
					children: buildItemTree(allListItems, i.id, folder)
				}));
		}

		for (const folder of reportFolders) {
			const folderLists = allLists
				.filter((l) => l.folderId === folder.id && !isListEffectivelyArchived(l, allFolders) && !l.done)
				.filter((l) => {
					if (mode === 'favourites') {
						return l.favourite || folder.favourite;
					}
					return true;
				})
				.sort((a, b) => a.order - b.order);

			const blocks: ListBlock[] = [];
			for (const list of folderLists) {
				const listItems = allItemsNow.filter((i) => i.listId === list.id);
				const topItems = listItems
					.filter(
						(i) => !isItemDone(i, folder) && !i.heading && !i.note && (i.parentId ?? null) === null
					)
					.sort((a, b) => a.order - b.order)
					.map((i) => ({
						id: i.id,
						name: i.name,
						date: i.createdAt
							? new Date(i.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' })
							: '',
						isNote: false,
						done: isItemDone(i, folder),
						children: buildItemTree(listItems, i.id, folder)
					}));
				if (topItems.length > 0) {
					blocks.push({ listName: list.name, listId: list.id, items: topItems });
				}
			}
			if (blocks.length > 0) folderBlocks.push({ folderName: folder.name, folderId: folder.id, parentId: folder.parentId, lists: blocks });
		}

		const hasContents = mode === 'smart-folder' && folderBlocks.length > 0 && showReportContents(reportName);
		const resolveItemLabel = (name: string) => splitWithTags(name)
			.map((p) => (p.type === 'item-ref' || p.type === 'list-ref' || p.type === 'folder-ref' || p.type === 'wiki-ref')
				? resolveRef(p.type, p.value) : p.value)
			.join('');

		// Build plain-text version (for "Copy as text" button)
		const plainLines: string[] = [
			`SMART FOLDER: ${reportName}`,
			`Generated: ${dateStr} ${timeStr}`,
			''
		];

		function addItemLines(lines: string[], items: ItemEntry[], indent: string) {
			for (const item of items) {
				const prefix = item.isNote ? '↳ ' : '• ';
				const resolved = resolveItemLabel(item.name);
				lines.push(`${indent}${prefix}${resolved}${item.date ? `  (${item.date})` : ''}`);
				if (item.children.length > 0) addItemLines(lines, item.children, indent + '  ');
			}
		}

		if (folderBlocks.length === 0) {
			plainLines.push('(No uncompleted todos found)');
		} else {
			for (const fb of folderBlocks) {
				plainLines.push(fb.folderName);
				for (const lb of fb.lists) {
					plainLines.push(`  ${lb.listName}`);
					addItemLines(plainLines, lb.items, '    ');
				}
				plainLines.push('');
			}
		}
		const plainText = plainLines.join('\n');

		// Build HTML — block-level items so CSS margin-left keeps all wrapped
		// lines aligned without needing leading spaces.
		function esc(s: string) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

		function renderContents(entries: ReportContentsEntry[]): string {
			const links = entries.map(entry => {
				const link = `<a href="#${entry.id}">${esc(entry.label)}</a>`;
				const children = entry.children.length > 0 ? renderContents(entry.children) : '';
				if (entry.kind === 'folder' && children) {
					const label = esc(entry.label).replace(/"/g, '&quot;');
					return `<li class="report-folder-entry">${link}<details><summary aria-label="Toggle ${label}"></summary>${children}</details></li>`;
				}
				return `<li>${link}${children}</li>`;
			});
			return `<ul>${links.join('')}</ul>`;
		}

		function anchorAttributes(kind: 'folder' | 'list' | 'item', id: string): string {
			return hasContents ? ` id="${reportAnchor(kind, id)}" tabindex="-1"` : '';
		}

		let bodyHtml = '';

		function renderItemHtml(item: ItemEntry, depth: number): string {
			let html = `<div class="item"${depth === 0 ? anchorAttributes('item', item.id) : ''} style="margin-left: ${depth * 2}ch">`;
			if (item.isNote) {
				html += '<span class="note-mark">↳ </span>';
			} else if (mode === 'smart-folder') {
				const checkbox = reportTodoCheckbox(item.done);
				html += `<span class="bullet" role="img" aria-label="${checkbox.label}">${checkbox.symbol}</span> `;
			} else {
				html += '<span class="bullet">• </span>';
			}
			const nameHtml = splitWithTags(item.name)
				.map((p) => {
					if (p.type === 'url') return `<a class="ref-url" href="${esc(p.value)}" target="_blank" rel="noopener noreferrer">${esc(p.value)}</a>`;
					if (p.type === 'tag') return `<span class="ref-tag">${esc(p.value)}</span>`;
					if (p.type === 'item-ref' || p.type === 'list-ref' || p.type === 'folder-ref' || p.type === 'wiki-ref') return `<span class="ref-pill">${esc(resolveRef(p.type, p.value))}</span>`;
					return esc(p.value);
				})
				.join('');
			const date = item.date ? `<span class="date"> (${esc(item.date)})</span>` : '';
			html += `${nameHtml}${date}</div>`;
			for (const child of item.children) {
				html += renderItemHtml(child, depth + 1);
			}
			return html;
		}

		if (folderBlocks.length === 0) {
			bodyHtml = '<p class="empty">(No uncompleted todos found)</p>';
		} else {
			for (const fb of folderBlocks) {
				bodyHtml += `<div class="folder-block">`;
				bodyHtml += `<div class="folder-name"${anchorAttributes('folder', fb.folderId)}>${esc(fb.folderName)}</div>`;
				for (const lb of fb.lists) {
					bodyHtml += `<div class="list-block">`;
					bodyHtml += `<div class="list-name"${anchorAttributes('list', lb.listId)}>${esc(lb.listName)}</div>`;
					for (const item of lb.items) {
						bodyHtml += renderItemHtml(item, 0);
					}
					bodyHtml += `</div>`;
				}
				bodyHtml += `</div>`;
			}
		}
		if (hasContents) {
			const contents = renderContents(buildReportContents(folderBlocks, resolveItemLabel));
			bodyHtml = `<div class="report-layout">
<nav class="report-contents" aria-label="Table of contents">
	<details open>
		<summary>
			<span class="report-contents-show">Show contents</span><span class="report-contents-hide">Hide contents</span>
			<span class="report-contents-rail-icon" aria-hidden="true">›</span>
		</summary>
		${contents}
	</details>
</nav>
<main>${bodyHtml}</main>
</div>`;
		}

		const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Smart Folder: ${esc(reportName)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: ui-monospace, 'Cascadia Code', 'Fira Mono', monospace; font-size: ${settings.reportFontSize}px; line-height: 1.6; background: #000; color: #fff; padding: 1.5rem 4px 4rem; max-width: 860px; }
  h1 { font-size: 1rem; font-weight: 700; color: #cba6f7; margin-bottom: 0.2rem; }
  .meta { color: #888; margin-bottom: 2rem; font-size: 0.85rem; }
  .folder-block { margin-bottom: 1.5rem; }
  .folder-name { font-weight: 700; color: #89b4fa; padding-bottom: 0.15rem; border-bottom: 1px solid #333; margin-bottom: 0.4rem; }
  .list-block { margin-left: 2ch; margin-top: 0.6rem; }
  .list-name { color: #a6e3a1; font-style: italic; margin-bottom: 0.15rem; }
  .item { color: #fff; word-break: break-word; }
  .bullet, .note-mark { color: #888; }
  .date { color: #888; font-size: 0.85em; }
  .empty { color: #888; }
  .ref-pill { background: #313244; color: #cba6f7; border-radius: 4px; padding: 0 0.3em; font-size: 0.9em; }
  .ref-url { color: #89b4fa; word-break: break-all; }
  .ref-tag { color: #f38ba8; }
  .copy-btn { position: fixed; bottom: 1.2rem; right: 1.2rem; padding: 0.55rem 1.1rem; background: #cba6f7; color: #000; border: none; border-radius: 8px; cursor: pointer; font-size: 0.85rem; font-weight: 700; font-family: inherit; opacity: 0.9; }
  .copy-btn:hover { opacity: 1; }
  .copy-btn.copied { background: #a6e3a1; }
  ${hasContents ? `body { max-width: 1200px; }
  ${reportContentsCss}` : ''}
</style>
</head>
<body>
<h1>📋 ${esc(reportName)}</h1>
<div class="meta">Generated: ${esc(dateStr)} ${esc(timeStr)}</div>
${bodyHtml}
<button class="copy-btn" id="copyBtn" title="Copy as text" onclick="
  navigator.clipboard.writeText(document.getElementById('pt').textContent).then(() => {
    const b = document.getElementById('copyBtn');
    b.textContent = '✓';
    b.classList.add('copied');
    setTimeout(() => { b.textContent = '⎘'; b.classList.remove('copied'); }, 2000);
  });
">⎘</button>
<pre id="pt" style="display:none">${esc(plainText)}</pre>
</body>
</html>`;

		const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.target = '_blank';
		a.rel = 'noopener noreferrer';
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
		setTimeout(() => URL.revokeObjectURL(url), 60000);
	}

	$effect(() => {
		if (!showReportsMenu) return;
		function dismiss(e: PointerEvent) {
			if (!(e.target as HTMLElement)?.closest('.reports-wrap')) showReportsMenu = false;
		}
		document.addEventListener('pointerdown', dismiss, { capture: true });
		return () => document.removeEventListener('pointerdown', dismiss, { capture: true });
	});

	// ── URL hash sync ────────────────────────────────────────────────────────────
	// Use pushState so the browser back button works between navigations.
	let _lastHash = typeof window !== 'undefined' ? window.location.hash : '';
	$effect(() => {
		if (typeof window !== 'undefined' && (window.location.hash.startsWith('#wiki') || window.location.hash.startsWith('#w/') || window.location.hash.startsWith('#item:') || window.location.hash.startsWith('#i/'))) {
			return;
		}
		const hash = buildHash(breadcrumb, openListId, showNearby, openListFolderId);
		if (hash !== _lastHash) {
			history.pushState(null, '', hash || '#');
			_lastHash = hash;
		}
	});

	// Restore state when the user presses the browser back/forward button.
	$effect(() => {
		if (typeof window === 'undefined') return;
		function onPopState() {
			const { breadcrumb: crumbs, openListId: listId, listFolderId, nearby, wikiPage, itemId } = parseHash();
			if (wikiPage) {
				wikiInitialPage = wikiPage;
				showWikiModal = true;
				_lastHash = window.location.hash;
				return;
			}
			if (showWikiModal) {
				showWikiModal = false;
			}
			if (itemId) {
				const item = readAllItems().find((it) => it.id === itemId);
				if (item) {
					openListId = item.listId;
					openItemId = itemId;
					_lastHash = window.location.hash;
					return;
				}
			}
			showNearby = nearby ?? false;
			breadcrumb = crumbs;
			if (listId) openListAt(listId, listFolderId ?? null);
			else openListId = null;
			openItemId = null;
			nearbyOpenedTarget = null;
			_lastHash = window.location.hash;
		}
		window.addEventListener('popstate', onPopState);
		window.addEventListener('hashchange', onPopState);
		return () => {
			window.removeEventListener('popstate', onPopState);
			window.removeEventListener('hashchange', onPopState);
		};
	});

	// Pre-effects can run during initialization; keep these below all referenced state.
	$effect.pre(() => {
		void currentFolderId; // track navigation
		// Always cancel any in-progress rename when navigating — don't auto-submit,
		// as calling submitRename() inside this effect can cause a secondary effect
		// cycle when it mutates renamingId.
		renamingId = null;
		infoTarget = null;
		markTarget = null;
		markFeedback = '';
		activeTagFilter = null;
		// Close create forms so they don't linger in the wrong folder context
		showNewFolder = false;
		showNewList = false;
		newFolderName = '';
		newFolderColor = '#6366f1';
		newListName = '';
		newListType = 'plain';
		newListColor = '#6366f1';
		touchDragKind = null;
		touchDragFrom = null;
		touchDragOver = null;
		confirmAction = null;
		// Do NOT clear the tag — the user navigates specifically to find the move target
	});

	// Pending live actions must not survive a switch into or out of a historical document.
	$effect.pre(() => {
		void commitState.isHistorical;
		void commitState.commitId;
		untrack(() => {
			showUndoConfirm = false;
			favouriteFolderId = null;
			confirmAction = null;
			renamingId = null;
			showNewFolder = false;
			showNewList = false;
			showQuickAdd = false;
			quickAddValue = '';
			quickAddTagSuggestions = [];
			sfDialogFolder = null;
			checkboxesFolder = null;
			defaultItemsFolder = null;
			markTarget = null;
			markFeedback = '';
			touchDragKind = null;
			touchDragFrom = null;
			touchDragOver = null;
			clearTag();
		});
	});
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

{#if queryEditor && !commitState.isHistorical}
	<SmartReportQueryDialog initialName={queryEditor.name} initialQuery={queryEditor.source} onClose={() => queryEditor = null} />
{/if}

{#if showNearby}
	<NearbyErrandsScreen initialSection={settings.nearbyStartSection} onBack={() => { clearNearbyReturnSnapshot(); showNearby = false; }} onOpenList={openFromNearby} onOpenItem={openFromNearby} />
{:else if openSheetId}
	<SpreadsheetScreen sheetId={openSheetId} onBack={() => openSheetId = null} />
{:else if openListId}
	<ListScreen bind:favouriteFolderId bind:listFolderId={openListFolderId} onOpenItem={(listId, itemId) => { nearbyOpenedTarget = null; openListId = listId; openItemId = itemId; }} listId={openListId} highlightItemId={openItemId} onReturnNearby={nearbyOpenedTarget?.listId === openListId && nearbyOpenedTarget?.itemId === openItemId ? () => { armNearbyReturnSnapshot(); returnToNearby(); } : undefined} onOpenNearby={() => { clearNearbyReturnSnapshot(); nearbyOpenedTarget = null; showNearby = true; }} orderedLists={navOrderedLists} onHome={() => { nearbyOpenedTarget = null; openListId = null; openItemId = null; breadcrumb = [null]; }} onOpenList={(id) => { nearbyOpenedTarget = null; openItemId = null; openListId = id; }} onOpenFavouritesOrder={() => { if (commitState.isHistorical) return; nearbyOpenedTarget = null; previousListId = openListId; openListId = null; openItemId = null; showFavouritesOrder = true; }} savedSearch={searchToRestore?.query ?? null} onRestoreSearch={() => { nearbyOpenedTarget = null; openListId = null; openItemId = null; breadcrumb = [null]; restoreSearch(); }} onTagClick={(tag) => {
		nearbyOpenedTarget = null;
		openListId = null;
		openItemId = null;
		breadcrumb = [null];
		startSearch('#' + tag);
		searchToRestore = { query: searchQuery, ...searchOptions };
	}} onNavigateTo={(folderId) => {
		nearbyOpenedTarget = null;
		openListId = null;
		openItemId = null;
		// Reconstruct the full ancestor path to folderId so the breadcrumb is correct
		// regardless of which folder the user was in when they opened the list.
		const trail: (string | null)[] = [null];
		const visited = new Set<string>();
		let fid: string | null = folderId;
		const ancestors: string[] = [];
		while (fid !== null) {
			if (visited.has(fid)) break;
			visited.add(fid);
			ancestors.unshift(fid);
			const f = allFolders.find((x) => x.id === fid);
			fid = f?.parentId ?? null;
		}
		breadcrumb = [...trail, ...ancestors];
	}} />
{:else if showFavouritesOrder}
	<FavouritesOrderScreen
		bind:favouriteFolderId
		onBack={() => {
			showFavouritesOrder = false;
			if (previousListId) {
				openListId = previousListId;
				previousListId = null;
			}
		}}
		onNavigateFolder={(folderId) => {
			showFavouritesOrder = false;
			previousListId = null;
			const trail: (string | null)[] = [null];
			const visited = new Set<string>();
			let fid: string | null = folderId;
			const ancestors: string[] = [];
			while (fid !== null) {
				if (visited.has(fid)) break;
				visited.add(fid);
				ancestors.unshift(fid);
				const f = allFolders.find((x) => x.id === fid);
				fid = f?.parentId ?? null;
			}
			breadcrumb = [...trail, ...ancestors];
		}}
		onNavigateList={(listId) => {
			showFavouritesOrder = false;
			previousListId = null;
			openListId = listId;
		}}
	/>
{:else if showSettings}
	<SettingsScreen onBack={() => (showSettings = false)} {onLogout} />
{:else if showCommitsModal}
	<CommitsScreen onBack={() => (showCommitsModal = false)} />
{:else if showWikiModal}
	<WikiModal
		initialPageId={wikiInitialPage}
		onClose={() => (showWikiModal = false)}
		onNavigateToList={(listId) => openFromWiki(listId)}
		onNavigateToItem={(itemId) => {
			const item = readAllItems().find((i) => i.id === itemId);
			if (item) openFromWiki(item.listId, item.id);
		}}
		onNavigateToFolder={(folderId) => {
			showWikiModal = false;
			breadcrumb = [folderId];
		}}
	/>
{:else}
	<div class="screen">
		<!-- Header -->
		<header>
			{#if commitState.isHistorical}
				<div class="historical-banner">
					<span class="historical-label">Viewing Historical Commit</span>
					<button class="historical-exit" onclick={exitCommitView}>Exit</button>
				</div>
			{/if}
			<div class="header-left">
				<Breadcrumb items={breadcrumbItems} searchLabel={!showSearch ? searchToRestore?.query ?? null : null} onRestoreSearch={restoreSearch} />
				<button class="icon-btn search-btn" class:search-active={showSearch} onclick={toggleSearch} aria-label={showSearch ? 'Close search' : 'Search'}>
					🔍
				</button>
				<button type="button" class="icon-btn" onclick={() => showSavedSearches = true}
					aria-label="Saved searches" aria-haspopup="dialog" title="Saved searches">🔖</button>
				{#if !commitState.isHistorical}
					<button class="icon-btn quick-add-btn" class:quick-add-active={showQuickAdd} onclick={toggleQuickAdd} aria-label={showQuickAdd ? 'Close quick add' : 'Quick add'} title="Quick add">
						⚡
					</button>
				{/if}
			</div>

			<!-- No breadcrumb menu items currently -->
			<!-- {#if !isInArchiveView && currentFolderId !== ARCHIVE_ID} -->

			<div class="header-actions">
				<a
					class="icon-btn"
					href="#wiki:start"
					onclick={(e) => {
						if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
						e.preventDefault();
						showReportsMenu = false;
						showWikiModal = true;
						wikiInitialPage = 'start';
					}}
					aria-label="Mini Wiki"
					title="Mini Wiki"
				>📖</a>
				<button class="icon-btn" onclick={() => { clearNearbyReturnSnapshot(); showReportsMenu = false; showNearby = true; }} aria-label="Nearby errands" title="Nearby errands">🚗</button>
				{#if currentFolderId === null && hasArchived}
					<button class="icon-btn" onclick={() => (breadcrumb = [...breadcrumb, ARCHIVE_ID])} aria-label="Archived">
						📦
					</button>
				{/if}
				<div class="reports-wrap">
					{#if !commitState.isHistorical}
						<button class="icon-btn" onclick={() => { if (!commitState.isHistorical) showUndoConfirm = true; }} aria-label="Undo last action" title="Undo last action">↩️</button>
					{/if}
					<button class="icon-btn" onclick={() => showReportsMenu = !showReportsMenu} aria-label="Smart Folder Reports">📋</button>
					{#if showReportsMenu}
						<div class="reports-menu">
							<button class="reports-item reports-item-split" onclick={(e) => {
								const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
								showReportsMenu = false;
								if (e.clientX < rect.left + rect.width / 2) {
									window.open(appUrl('/favourites'), '_blank');
								} else {
									generateReport('⭐ Favourites', 'favourites');
								}
							}}>
								<span class="split-left-zone" aria-hidden="true">⟳</span>
								<span class="split-name" style="font-weight: 600;"><span style="font-size: 0.85em;">⭐</span> Favourites</span>
								<span class="split-right-zone" aria-hidden="true">📤</span>
							</button>
							<a class="reports-item reports-link" href={appUrl('/trip-stops-report')} target="_blank" rel="noopener noreferrer" onclick={() => showReportsMenu = false}>Trip Stops</a>
							{#if getReportQueries().size > 0 || !commitState.isHistorical}
								<div class="reports-header">Query Reports</div>
								{#if !commitState.isHistorical}<button type="button" class="reports-item" onclick={() => openQueryEditor()}>New query report</button>{/if}
								{#each [...getReportQueries()].sort(([a], [b]) => a.localeCompare(b)) as [name, source] (name)}
									<div class="query-report-row">
										<a class="reports-item reports-link" href={appUrl(`/report/${encodeURIComponent(name)}`)} target="_blank" rel="noopener noreferrer" onclick={() => showReportsMenu = false}>{name}</a>
										{#if !commitState.isHistorical}<button type="button" class="sf-settings-btn" aria-label={`Edit query for ${name}`} title="Edit query" onclick={() => openQueryEditor(name, source)}>⚙</button>{/if}
									</div>
								{/each}
							{/if}

							{#if sfReportNames().length > 0}
								<div class="reports-header">Smart Folders</div>
								{#each sfReportNames() as rname}
					<button class="reports-item reports-item-split" onclick={(e) => {
							const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
							showReportsMenu = false;
							if (e.clientX < rect.left + rect.width / 2) {
									window.open(appUrl(`/report/${encodeURIComponent(rname)}`), '_blank');
							} else {
								generateReport(rname);
							}
						}}>
							<span class="split-left-zone" aria-hidden="true">⟳</span>
							<span class="split-name">{rname}</span>
							<span class="split-right-zone" aria-hidden="true">📤</span>
						</button>
								{/each}
							{/if}
							</div>
						{/if}
					</div>
				<button class="icon-btn" onclick={() => {
					showCommitsModal = true;
				}} aria-label="Version History">🕒</button>
				<button class="icon-btn" onclick={() => (showSettings = true)} aria-label="Settings">
					⚙
				</button>
				<div class="system-status">
					<SWBadge />
					<SyncBadge status={syncState.status} />
				</div>
			</div>
		</header>

		{#if showQuickAdd && !commitState.isHistorical}
			<div class="universal-bar quick-add-bar">
				<form
					class="universal-row"
					onsubmit={(e) => { e.preventDefault(); submitQuickAdd(); }}
				>
					<div class="input-wrap">
						<textarea
							bind:this={quickAddInputEl}
							class="universal-input has-toggle"
							placeholder={quickAddIsNote ? 'Add note to quick list…' : 'Add item to quick list…'}
							bind:value={quickAddValue}
							rows="1"
							enterkeyhint="done"
							oninput={() => { resizeQuickAdd(); updateQuickAddTagSuggestions(); }}
							onkeydown={(e) => {
								if (e.key === 'Escape') {
									if (quickAddTagSuggestions.length) {
										quickAddTagSuggestions = [];
										e.preventDefault();
										return;
									}
									showQuickAdd = false;
								}
								if (e.key === 'Enter' && !e.shiftKey) {
									e.preventDefault();
									submitQuickAdd();
									quickAddTagSuggestions = [];
								}
							}}
							onblur={() => setTimeout(() => { quickAddTagSuggestions = []; }, 150)}
						></textarea>
						<button
							type="button"
							class="type-toggle-btn"
							class:is-note={quickAddIsNote}
							onpointerdown={(e) => {
								e.preventDefault();
								quickAddIsNote = !quickAddIsNote;
								focusQuickAddInput();
							}}
							aria-label="Toggle note/todo"
						>{quickAddIsNote ? '📝' : '☑'}</button>
					</div>
				</form>
				{#if quickAddTagSuggestions.length > 0}
					<div class="tag-autocomplete">
						{#each quickAddTagSuggestions as tag}
							<button class="tag-ac-item" onpointerdown={(e) => { e.preventDefault(); applyQuickAddTagSuggestion(tag); }}>#{tag}</button>
						{/each}
					</div>
				{/if}
				{#if quickAddToast}
					<div class="quick-add-toast">
						{quickAddToast.message}
					</div>
				{/if}
			</div>
		{/if}

		{#if showSavedSearches}
			<SavedSearchesDialog
				initialQuery={showSearch ? searchQuery : ''}
				initialMode={showSearch ? searchOptions.mode : 'phrase'}
				onClose={() => showSavedSearches = false}
				onRun={(search) => { showSavedSearches = false; startSearch(search.query, search); }}
			/>
		{/if}

		{#if showSearch}
			<div class="search-bar">
				<button
					class="search-unchecked-btn"
					class:search-unchecked-active={searchOptions.uncheckedOnly}
					onclick={() => searchOptions.uncheckedOnly = !searchOptions.uncheckedOnly}
					title={searchOptions.uncheckedOnly ? 'Showing unchecked only' : 'Showing all'}
					aria-label={searchOptions.uncheckedOnly ? 'Show all' : 'Show unchecked only'}
				>{searchOptions.uncheckedOnly ? '☐' : '☑'}</button>
				<input
					bind:this={searchInputEl}
					bind:value={searchQuery}
					type="search"
					class="search-input"
					placeholder="Search folders, lists, items…"
					autocomplete="off"
					autocorrect="off"
					spellcheck={false}
				/>
				{#if searchOptions.mode !== 'phrase'}<span class="search-mode">{searchOptions.mode === 'and' ? 'AND' : 'OR'}</span>{/if}
				{#if searchQuery}
					<button class="search-clear" onclick={() => searchQuery = ''} aria-label="Clear search">✕</button>
				{/if}
			</div>
		{/if}

		<!-- Pinned items bar -->
		{#if allPinnedItems.length > 0}
			<div class="pin-bar">
				<span class="pin-label">📍</span>
				{#each allPinnedItems as pItem}
					{@const pItemList = allLists.find((l) => l.id === pItem.listId)}
					{@const pItemFolder = allFolders.find((f) => f.id === pItemList?.folderId)}
					<button
						class="pin-chip"
						class:pin-chip-checked={!pItem.heading && !pItem.note && isItemDone(pItem, pItemFolder)}
						onclick={() => { openListId = pItem.listId; renamingId = null; }}
						title={`${pItem.name} — ${pItemList?.name ?? '…'}`}
					>{pItem.name}<span class="pin-chip-list"> ({pItemList?.name ?? '…'})</span></button>
				{/each}
			</div>
		{/if}

		{#if favouriteItems.length > 0 || !commitState.isHistorical}
			<div class="fav-bar" role="group" aria-label="Favourites">
				<FavouritesBar
					entries={favouriteItems}
					folders={allFolders}
					bind:favouriteFolderId
					onRearrange={commitState.isHistorical ? undefined : () => showFavouritesOrder = true}
					onOpenFolder={(id) => {
						const folder = allFolders.find(folder => folder.id === id);
						if (!folder) return;
						breadcrumb = [null, ...ancestorIds(folder), id];
						openListId = null;
						renamingId = null;
					}}
					onOpenList={(id) => { openListId = id; renamingId = null; }}
				/>
			</div>
		{/if}

		<!-- Hashtags bar — shown when there are tags in the current folder's content -->
		{#if !isInArchiveView && !showSearch && allTags.length > 0}
			<div class="tags-bar">
				<span class="tags-label">#</span>
				{#each allTags as tag}
					<button
						class="tags-chip"
						class:tags-chip-active={activeTagFilter === tag}
						onclick={() => { activeTagFilter = activeTagFilter === tag ? null : tag; }}
					>#{tag}</button>
				{/each}
			</div>
		{/if}

		<!-- Tag indicator strip (outside .content so it stays visible while scrolling) -->
		{#if hasTag && !commitState.isHistorical}
			<div class="tag-strip">
				<span>🏷 {taggedFolderId ? '📁 ' + (allFolders.find(f => f.id === taggedFolderId)?.name ?? '…') : '📋 ' + (allLists.find(l => l.id === taggedListId)?.name ?? '…')} tagged — navigate to destination and tap ⋮ → Move Tagged Here</span>
				{#if taggedFolderId}
					<button class="tag-root-btn" onclick={() => moveTaggedTo(null)} title="Move to root">🏠</button>
				{/if}
				<button onclick={clearTag}>✕</button>
			</div>
		{/if}

		<!-- Up button -->
		<div class="content" class:search-fullscreen={searchFullScreen}>
		{#if showSearch && searchQuery.trim()}
			<!-- Search results -->
			{#if searchResults.length === 0}
				<div class="search-empty">No results for "{searchQuery.trim()}"</div>
			{:else}
				{#snippet searchResultRow(result: SearchResult)}
					<button class="search-result-row" onclick={() => openSearchResult(result)}>
						{#if result.kind === 'folder'}
							<span class="result-icon">📁</span>
							<span class="result-info">
								<span class="result-name">{#each splitWithTags(result.data.name) as part}{#if part.type === 'tag'}<span class="tag-pill" style="--pill-color:{result.data.color}">{part.value}</span>{:else}{part.value}{/if}{/each}</span>
								<span class="result-path">{result.path}</span>
							</span>
							<span class="result-kind-badge">Folder</span>
						{:else if result.kind === 'list'}
							<span class="result-icon">{result.data.type === 'priced' ? '💰' : '📋'}</span>
							<span class="result-info">
								<span class="result-name" class:result-done={result.data.done}>{#each splitWithTags(result.data.name) as part}{#if part.type === 'tag'}<span class="tag-pill" style="--pill-color:{result.data.color}">{part.value}</span>{:else}{part.value}{/if}{/each}</span>
								<span class="result-path">{result.path}</span>
							</span>
							<span class="result-kind-badge">List</span>
						{:else if result.kind === 'list-folder'}
							<span class="result-icon">📁</span>
							<span class="result-info">
								<span class="result-name">{#each splitWithTags(result.data.name) as part}{#if part.type === 'tag'}<span class="tag-pill" style="--pill-color:{result.listData.color}">{part.value}</span>{:else}{part.value}{/if}{/each}</span>
								<span class="result-path">{result.path}</span>
							</span>
							<span class="result-kind-badge">Folder in list</span>
						{:else}
							{@const itemFolder = allFolders.find((f) => f.id === result.listData.folderId)}
							{@const itemDone = isItemDone(result.data, itemFolder)}
							<span class="result-icon">{itemDone ? '☑' : '📄'}</span>
							<span class="result-info">
								<span class="result-name" class:result-done={itemDone}>{#each splitWithTags(result.data.name) as part}{#if part.type === 'tag'}<span class="tag-pill" style="--pill-color:{result.listData.color}">{part.value}</span>{:else}{part.value}{/if}{/each}</span>
								<span class="result-path">{result.path}</span>
							</span>
							<span class="result-kind-badge">Item</span>
						{/if}
					</button>
				{/snippet}
				{#if searchGroups}
					<!-- One toggle, pinned over whichever group heading is frozen at the top. -->
					<div class="search-fullscreen-anchor"><button type="button" class="search-fullscreen-btn" onclick={() => searchFullScreenWanted = !searchFullScreen} aria-pressed={searchFullScreen} aria-label={searchFullScreen ? 'Exit full screen' : 'Show results full screen'} title={searchFullScreen ? 'Exit full screen' : 'Full screen'}>{searchFullScreen ? '⤡' : '⤢'}</button></div>
					{#each searchGroups as group (group.key)}
						<div class="search-group-header"><span class="search-group-title">{group.terms.length ? group.terms.join(', ') : 'Other matches'} <span class="search-group-count">({group.results.length})</span></span></div>
						{#each group.results as result}{@render searchResultRow(result)}{/each}
					{/each}
				{:else}
					{#each searchResults as result}{@render searchResultRow(result)}{/each}
				{/if}
			{/if}
		{:else}
		{#if breadcrumb.length > 1 || !isInArchiveView}
			<div class="nav-bar">
				{#if breadcrumb.length > 1}
					<button class="nav-up" onclick={() => (breadcrumb = breadcrumb.slice(0, -1))}>↑ Up</button>
				{/if}
				{#if !isInArchiveView && !commitState.isHistorical}
					<button class="nav-action" onclick={() => (showNewFolder = true)}>+ Folder</button>
					{#if currentFolderId}
						<button class="nav-action" onclick={() => openNewList()}>+ List</button>
					{/if}
					<button
						class="nav-action filter-btn"
						class:filter-active={filterView !== 'all'}
						onclick={cycleFilter}
						title="Filter: show all, unchecked only, or checked only"
					>{filterView === 'all' ? 'All' : filterView === 'unchecked' ? '✗ only' : '✓ only'}</button>
				{/if}
			</div>
		{/if}

		<!-- Active tag filter empty state -->
		{#if activeTagFilter !== null && childFolders.length === 0 && childLists.length === 0}
			<div class="tag-filter-empty">No folders or lists tagged <strong>#{activeTagFilter}</strong> here.</div>
		{/if}

		<!-- First-launch prompt -->
		{#if showFirstLaunch}
			<div class="empty-prompt">
				<p>Welcome! Create your first folder to get started.</p>
				<button onclick={() => (showNewFolder = true)}>Create Folder</button>
			</div>
		{/if}
		
		<!-- Local database loading state -->
		{#if !idbSynced.done}
			<div class="empty-prompt">
				{#if localSaveState.status === 'error'}
					<p role="alert">{localSaveState.error ?? 'Could not load data from this device.'}</p>
					<div class="empty-prompt-actions">
						<button onclick={() => retryLocalLoad(yjsUrl())}>Retry</button>
						<button onclick={() => window.location.reload()}>Reload page</button>
					</div>
				{:else}
					<p>Loading data from local storage...</p>
				{/if}
			</div>
		{:else if awaitingInitialSync}
			<div class="empty-prompt" role="status" aria-live="polite">
				<p>{initialSyncMessage}</p>
				{#if syncState.download && !syncState.error && !auth.needsLogin}
					<p>Downloaded {formatDownloadBytes(syncState.download.received)}{#if syncState.download.total !== null} of {formatDownloadBytes(syncState.download.total)} ({Math.min(100, Math.floor(syncState.download.received / syncState.download.total * 100))}%){/if}</p>
				{/if}
			</div>
		{/if}

		<!-- Mixed Folders and Lists -->
		{#snippet folderRow(folder: Folder, i: number)}
			{@const isPathThrough = isInArchiveView && pathThroughFolderIds.has(folder.id) && !folder.archived}
			<div
				id="row-{folder.id}"
				class="row folder-row"
				class:cursored={activeCursorId === folder.id}
				class:done={folder.done}
				class:archived={folder.archived}
				class:drag-source={touchDragKind === 'mixed' && touchDragFrom === i}
				class:drag-above={touchDragKind === 'mixed' && touchDragOver === i && touchDragFrom !== null && touchDragFrom > i}
				class:drag-below={touchDragKind === 'mixed' && touchDragOver === i && touchDragFrom !== null && touchDragFrom < i}
				data-drag-kind="mixed"
				data-drag-index={i}
				style="--row-color:{folder.color}"
			>
				{#if !isPathThrough}
					<button class="check-circle" disabled={commitState.isHistorical} onclick={() => { if (!commitState.isHistorical) updateFolder(folder.id, { done: !folder.done }); }} aria-label={folder.done ? 'Unmark complete' : 'Mark complete'} style={commitState.isHistorical ? 'cursor: default; opacity: 0.7' : ''}>
						{folder.done ? '☑' : '☐'}
					</button>
				{/if}
				{#if renamingId === folder.id && !commitState.isHistorical}
					<div class="rename-wrap">
						<input
							class="rename-input"
							bind:value={renameValue}
							onkeydown={(e) => { if (e.key === 'Enter') submitRename(); if (e.key === 'Escape') renamingId = null; }}
							autofocus
						/>
						<ColorPicker bind:value={renameColor} folderColor={allFolders.find((parent) => parent.id === folder.parentId)?.color} showSetAll bind:colorChildren={renameColorChildren} />
						<div class="rename-actions">
							<button class="rename-ok" onclick={submitRename}>✓</button>
							<button class="rename-cancel" onclick={() => renamingId = null}>✕</button>
						</div>
					</div>
				{:else}
					<button
						class="row-name"
						onclick={() => (breadcrumb = [...breadcrumb, folder.id])}
					>
						📁 {#each splitWithTags(folder.name) as part}{#if part.type === 'tag'}<span class="tag-pill" role="button" style="--pill-color:{folder.color}" onclick={(e) => { e.stopPropagation(); const t = part.value.slice(1).toLowerCase(); activeTagFilter = activeTagFilter === t ? null : t; }}>{part.value}</span>{:else}{part.value}{/if}{/each}{#if isPathThrough} <span class="path-through-hint">›</span>{/if}
					</button>
				{/if}
				{#if !isPathThrough}
					<button
						class="fav-btn"
						class:active={folder.favourite}
						onclick={() => { if (!commitState.isHistorical) toggleFavourite('folder', folder.id); }}
						aria-label={folder.favourite ? 'Unfavourite' : 'Favourite'}
						disabled={commitState.isHistorical}
						style={commitState.isHistorical ? 'cursor: default' : ''}
					>★</button>
					{#if !commitState.isHistorical}
					<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startDrag(e, 'mixed', i)}>☰</button>
					<RowMenu items={[
						{ label: '⚙ Folder settings', submenu: [
							{ label: 'ℹ️ Info', action: () => infoTarget = { kind: 'folder', data: folder } },
							{ label: '✏ Rename', action: () => startRename(folder.id, folder.name, 'folder', folder.color) },
							{ label: '☑ Checkboxes', action: () => { if (!commitState.isHistorical) checkboxesFolder = folder; } },
							{ label: '📋 Default Items', action: () => { if (!commitState.isHistorical) defaultItemsFolder = folder; } },
							{ label: folder.localNav ? '🌐 Global navigation' : '📂 Local navigation', action: () => { if (!commitState.isHistorical) updateFolder(folder.id, { localNav: !folder.localNav }); } },
						]},
						{ label: '📋 Smart Folder', action: () => { if (!commitState.isHistorical) { sfDialogFolder = folder; sfNewName = ''; sfAssignError = ''; } } },
						{ label: folder.archived ? '📤 Unarchive' : '📥 Archive', action: () => { if (!commitState.isHistorical) { folder.archived ? unarchiveFolder(folder.id) : archiveFolder(folder.id); } } },
						{ label: '🔗 Tag as Link', action: () => writeClipboard(`[[folder:${folder.id}]]`) },
						...(hasTag && taggedFolderId !== folder.id
							? [{ label: '📂 Move Tagged Here', action: () => moveTaggedTo(folder.id) }]
							: []),
						...(hasTag
							? [{ label: '✕ Clear Tag', action: clearTag }]
							: [{ label: '🏷 Tag (to move)', action: () => tagFolder(folder.id) }]),
						{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete folder "${folder.name}" and all its contents?`, () => deleteFolder(folder.id)) }
					]} />
					{/if}
				{/if}
			</div>
		{/snippet}

		{#snippet listRow(list: ListMeta, i: number)}
			<div
				id="row-{list.id}"
				class="row list-row"
				class:cursored={activeCursorId === list.id}
				class:done={list.done}
				class:archived={list.archived}
				class:drag-source={touchDragKind === 'mixed' && touchDragFrom === i}
				class:drag-above={touchDragKind === 'mixed' && touchDragOver === i && touchDragFrom !== null && touchDragFrom > i}
				class:drag-below={touchDragKind === 'mixed' && touchDragOver === i && touchDragFrom !== null && touchDragFrom < i}
				data-drag-kind="mixed"
				data-drag-index={i}
				style="--row-color:{list.color}"
			>
				{#if list.type === 'divider'}
					<div style="flex: 1; text-align: center; font-size: 0.85em; text-transform: uppercase; letter-spacing: 1px; color: var(--text-muted, #888); pointer-events: none;">
						{list.name}
					</div>
					{#if !commitState.isHistorical}
					<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startDrag(e, 'mixed', i)}>☰</button>
					<RowMenu items={[
						{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete divider?`, () => deleteList(list.id)) }
					]} />
					{/if}
				{:else}
					<button class="check-circle" disabled={commitState.isHistorical} onclick={() => { if (!commitState.isHistorical) updateList(list.id, { done: !list.done }); }} aria-label={list.done ? 'Unmark complete' : 'Mark complete'} style={commitState.isHistorical ? 'cursor: default; opacity: 0.7' : ''}>
						{list.done ? '☑' : '☐'}
					</button>
					{#if renamingId === list.id && !commitState.isHistorical}
						<div class="rename-wrap">
							<input
								class="rename-input"
								bind:value={renameValue}
								onkeydown={(e) => { if (e.key === 'Enter') submitRename(); if (e.key === 'Escape') renamingId = null; }}
								autofocus
							/>
							<ColorPicker bind:value={renameColor} folderColor={allFolders.find((folder) => folder.id === list.folderId)?.color} />
							<div class="rename-actions">
								<button class="rename-ok" onclick={submitRename}>✓</button>
								<button class="rename-cancel" onclick={() => renamingId = null}>✕</button>
							</div>
						</div>
					{:else}
						<button class="row-name" onclick={() => { openListId = list.id; renamingId = null; }}>
							{list.type === 'priced' ? '💰' : '📋'} {#each splitWithTags(list.name) as part}{#if part.type === 'tag'}<span class="tag-pill" role="button" style="--pill-color:{list.color}" onclick={(e) => { e.stopPropagation(); const t = part.value.slice(1).toLowerCase(); activeTagFilter = activeTagFilter === t ? null : t; }}>{part.value}</span>{:else}{part.value}{/if}{/each}{#if listWikiPages.has('list:' + list.id)}
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
							<span
								class="list-wiki-badge"
								title="Open list wiki page"
								onclick={(e) => { e.stopPropagation(); wikiInitialPage = `list:${list.id}`; showWikiModal = true; }}
							>📖</span>{/if}
						</button>
					{/if}
					<button
						class="fav-btn"
						class:active={list.favourite}
						onclick={() => { if (!commitState.isHistorical) toggleFavourite('list', list.id); }}
						aria-label={list.favourite ? 'Unfavourite' : 'Favourite'}
						disabled={commitState.isHistorical}
						style={commitState.isHistorical ? 'cursor: default' : ''}
					>★</button>
					{#if !commitState.isHistorical}
					<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startDrag(e, 'mixed', i)}>☰</button>
					<RowMenu items={[
						{ label: 'ℹ️ Info', action: () => infoTarget = { kind: 'list', data: list } },
						{ label: '✏ Rename', action: () => startRename(list.id, list.name, 'list', list.color) },
						{ label: list.archived ? '📤 Unarchive' : '📥 Archive', action: () => { if (!commitState.isHistorical) { list.archived ? unarchiveList(list.id) : archiveList(list.id); } } },
						{ label: '🔗 Tag as Link', action: () => writeClipboard(`[[list:${list.id}]]`) },
						{ label: '📖 Wiki Page', href: `#wiki:list:${encodeURI(list.id)}`, action: () => { wikiInitialPage = `list:${list.id}`; showWikiModal = true; } },
						...(hasTag
							? [{ label: '✕ Clear Tag', action: clearTag }]
							: [{ label: '🏷 Tag (to move)', action: () => tagList(list.id) }]),
						{ label: '🏷 Mark', submenu: [
							{ label: '🏷 Mark', action: () => markListDestination(list) },
							{ label: '🏷 Mark named', action: () => startNamedMark(list) }
						]},
						{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete list "${list.name}"?`, () => deleteList(list.id)) }
					]} />
					{/if}
				{/if}
			</div>
		{/snippet}

		{#each viewableItems.filter(i => i.type !== 'sheet') as item, i}
			{#if item.type === 'folder'}
				{@render folderRow(item.original, i)}
			{:else if item.type === 'list'}
				{@render listRow(item.original, i)}
			{/if}
		{/each}

		<!-- Spreadsheets -->
		{#each childSheets as sheet}
			<div 
				id="row-{sheet.id}"
				class="row sheet-row"
				class:cursored={activeCursorId === sheet.id}
			>
				<span class="sheet-icon">📊</span>
				{#if renamingId === sheet.id && !commitState.isHistorical}
					<div class="rename-wrap">
						<input
							class="rename-input"
							aria-label="Spreadsheet name"
							bind:value={renameValue}
							onkeydown={(e) => { if (e.key === 'Enter') submitRename(); if (e.key === 'Escape') renamingId = null; }}
						/>
						<div class="rename-actions">
							<button class="rename-ok" onclick={submitRename}>✓</button>
							<button class="rename-cancel" onclick={() => renamingId = null}>✕</button>
						</div>
					</div>
				{:else}
					<button class="row-name" onclick={() => openSheetId = sheet.id}>{sheet.name}</button>
				{/if}
				{#if !commitState.isHistorical}
				<RowMenu items={[
					{ label: 'ℹ️ Info', action: () => infoTarget = { kind: 'sheet', data: sheet } },
					{ label: '✏ Rename', action: () => startRename(sheet.id, sheet.name, 'sheet') },
					{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete spreadsheet "${sheet.name}"? All data will be lost.`, () => deleteSheet(sheet.id)) }
				]} />
				{/if}
			</div>
		{/each}






		<!-- Confirm dialog -->
		{#if confirmAction && !commitState.isHistorical}
			<ConfirmDialog
				message={confirmMsg}
				onConfirm={() => { confirmAction?.(); confirmAction = null; }}
				onCancel={() => (confirmAction = null)}
			/>
		{/if}

		<!-- Smart folder assign dialog -->
		{#if sfDialogFolder !== null && !commitState.isHistorical}
			{@const fid = sfDialogFolder.id}
			<div class="sf-backdrop" role="dialog" aria-modal="true"
				onclick={(e) => { if (e.target === e.currentTarget) sfDialogFolder = null; }}>
				<div class="sf-dialog">
					<div class="sf-title">📋 Smart Folders</div>
					<div class="sf-folder-name">📁 {sfDialogFolder.name}</div>
					{#if sfReportNames().length > 0}
						<div class="sf-section">Assign to report:</div>
						<div class="sf-list">
							{#each sfReportNames() as rname}
								{@const assigned = (getSmartFolders()[rname] ?? []).includes(fid)}
								<div class="sf-opt-row">
									<button
										class="sf-opt"
										class:sf-opt-active={assigned}
										onclick={() => { if (!commitState.isHistorical) { assigned ? removeFromReport(fid, rname) : assignToReport(fid, rname); } }}
									>{assigned ? '☑' : '☐'} {rname}</button>
									<button class="sf-settings-btn" onclick={() => openReportSettings(rname)} aria-label={`Settings for ${rname}`} title="Report settings">⚙</button>
									<button class="sf-del-btn" onclick={() => { if (!commitState.isHistorical) deleteReport(rname); }} aria-label="Delete report">🗑</button>
								</div>
							{/each}
						</div>
					{/if}
					<div class="sf-section">New report name:</div>
					<div class="sf-new-row">
						<input
							class="sf-input"
							bind:value={sfNewName}
							placeholder="Report name…"
							onkeydown={(e) => { if (e.key === 'Enter') createAssignedReport(fid); }}
						/>
						<button
							class="sf-add-btn"
							onclick={() => createAssignedReport(fid)}
							disabled={!sfNewName.trim()}
						>Add</button>
					</div>
					{#if sfAssignError}<p role="alert">{sfAssignError}</p>{/if}
					<button class="sf-close" onclick={() => sfDialogFolder = null}>Done</button>
				</div>
			</div>
			<dialog class="sf-settings" bind:this={sfSettingsDialog} aria-labelledby="smart-report-settings-title">
				<form class="sf-dialog" onsubmit={(event) => {
					event.preventDefault();
					if (!commitState.isHistorical && sfShowContents !== sfInitialShowContents) setReportContents(sfSettingsName, sfShowContents);
					sfSettingsDialog?.close();
				}}>
					<h2 id="smart-report-settings-title" class="sf-title">Report settings</h2>
					<div class="sf-folder-name">{sfSettingsName}</div>
					<label class="sf-settings-option"><input type="checkbox" bind:checked={sfShowContents} /> Show table of contents</label>
					<div class="sf-settings-actions">
						<button type="button" class="sf-close" onclick={() => sfSettingsDialog?.close()}>Cancel</button>
						<button type="submit" class="sf-add-btn">Save</button>
					</div>
				</form>
			</dialog>
		{/if}

		<!-- Named checkboxes dialog -->
		{#if checkboxesFolder !== null && !commitState.isHistorical}
			<FolderCheckboxesDialog folder={checkboxesFolder} onClose={() => checkboxesFolder = null} />
		{/if}

		{#if defaultItemsFolder !== null && !commitState.isHistorical}
			<FolderDefaultItemsDialog folder={defaultItemsFolder} onClose={() => defaultItemsFolder = null} />
		{/if}

		<!-- Info dialog -->
		{#if infoTarget}
			{@const d = infoTarget.data}
			<InfoDialog
				title={d.name}
				entityId={d.id}
				rows={infoTarget.kind === 'folder'
					? [
						{ label: 'Type', value: 'Folder' },
						{ label: 'Created', value: fmtDate(d.createdAt) },
						{ label: 'Modified', value: fmtDate(d.updatedAt) }
					]
					: infoTarget.kind === 'sheet'
					? [
						{ label: 'Type', value: 'Spreadsheet' },
						{ label: 'Created', value: fmtDate(d.createdAt) },
						{ label: 'Modified', value: fmtDate(d.updatedAt) }
					]
					: [
						{ label: 'Type', value: (d as ListMeta).type === 'priced' ? 'Priced list' : 'Plain list' },
						{ label: 'Created', value: fmtDate(d.createdAt) },
						{ label: 'Modified', value: fmtDate(d.updatedAt) }
					]}
				onClose={() => infoTarget = null}
			/>
		{/if}
		{/if}<!-- end search else -->
		</div><!-- end .content -->

		<!-- Named destination mark dialog -->
		{#if markTarget && !commitState.isHistorical}
			<div class="modal-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) markTarget = null; }}>
				<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mark-title" tabindex="-1"
					onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); markTarget = null; } }}>
					<form class="mark-form" onsubmit={(e) => { e.preventDefault(); submitNamedMark(); }}>
						<h2 id="mark-title">Mark named</h2>
						<p class="mark-destination">{allLists.find((list) => list.id === markTarget!.id)?.name ?? markTarget.name}</p>
						<label for="mark-name">Mark name</label>
						<input id="mark-name" bind:this={markNameInputEl} bind:value={markName} required />
						<p class="mark-hint">Reusing a name replaces its destination.</p>
						{#if markError}<p class="mark-error" role="alert">{markError}</p>{/if}
						<div class="modal-actions">
							<button type="submit" disabled={!markName.trim()}>Mark</button>
							<button type="button" onclick={() => markTarget = null}>Cancel</button>
						</div>
					</form>
				</div>
			</div>
		{/if}

		<!-- New folder form (outside .content to avoid iOS fixed-position clipping) -->
		{#if showNewFolder && !commitState.isHistorical}
			<div class="modal-backdrop">
				<div class="modal">
					<h2>New Folder</h2>
					<input
						placeholder="Folder name"
						bind:value={newFolderName}
						onkeydown={(e) => e.key === 'Enter' && submitNewFolder()}
						autofocus
					/>
					<ColorPicker bind:value={newFolderColor} />
					<div class="modal-actions">
						<button onclick={submitNewFolder} disabled={!newFolderName.trim()}>Create</button>
						<button onclick={() => { showNewFolder = false; newFolderName = ''; newFolderColor = '#6366f1'; }}>Cancel</button>
					</div>
				</div>
			</div>
		{/if}

		<!-- New list form (outside .content to avoid iOS fixed-position clipping) -->
		{#if showNewList && !commitState.isHistorical}
			<div class="modal-backdrop">
				<div class="modal">
					<h2>New List</h2>
					<input placeholder="Name (optional)" bind:value={newListName} />
					<div class="date-shortcuts">
						<span class="date-shortcuts-label">Date:</span>
						{#each [0, 1, 2, 3, 7] as offset}
							<button
								class:active={newListDateMode === 'offset' && newListDateOffset === offset}
								onclick={() => {
									newListDateMode = 'offset';
									newListDateOffset = offset;
									showCustomDatePicker = false;
									newListCustomDate = '';
								}}
							>{offset === 0 ? 'Today' : `+${offset}`}</button>
						{/each}
						<button
							class:active={showCustomDatePicker}
							onclick={() => {
								showCustomDatePicker = !showCustomDatePicker;
								if (showCustomDatePicker) {
									newListDateMode = 'custom';
									newListDateOffset = 0;
								} else {
									newListCustomDate = '';
									newListDateMode = 'default';
								}
							}}
							title="Pick a date"
						>📅</button>
					</div>
					{#if showCustomDatePicker}
						<input
							type="date"
							bind:value={newListCustomDate}
							onchange={() => (newListDateMode = 'custom')}
						/>
					{/if}
					<div class="type-toggle">
						<button
							class:active={newListType === 'plain'}
							onclick={() => (newListType = 'plain')}
						>Plain</button>
						<button
							class:active={newListType === 'priced'}
							onclick={() => (newListType = 'priced')}
						>Priced</button>
						<button
							class:active={newListType === 'divider'}
							onclick={() => (newListType = 'divider')}
						>Divider</button>
					</div>
					<ColorPicker bind:value={newListColor} />
					<div class="modal-actions">
						<button onclick={submitNewList}>Create</button>
						<button onclick={() => { showNewList = false; newListName = ''; newListType = 'plain'; newListColor = '#6366f1'; resetNewListDate(); }}>Cancel</button>
					</div>
				</div>
			</div>
		{/if}
	</div>
{/if}

{#if markFeedback}
	<div class="mark-feedback" role="status">{markFeedback}</div>
{/if}

{#if showUndoConfirm && !commitState.isHistorical}
	{#if canUndo()}
		<ConfirmDialog
			message={`Are you sure you want to undo your last action? (${getUndoCount()} action${getUndoCount() === 1 ? '' : 's'} left)`}
			confirmLabel="Yes, undo"
			onConfirm={() => {
				if (!commitState.isHistorical) undoLastAction();
				showUndoConfirm = false;
			}}
			onCancel={() => {
				showUndoConfirm = false;
			}}
		/>
	{:else}
		<ConfirmDialog
			message="There is nothing to undo."
			confirmLabel="OK"
			hideCancel={true}
			isDanger={false}
			onConfirm={() => {
				showUndoConfirm = false;
			}}
			onCancel={() => {
				showUndoConfirm = false;
			}}
		/>
	{/if}
{/if}

<style>
	.mark-form { display: flex; flex-direction: column; gap: 1rem; }
	.mark-destination { margin: 0; overflow-wrap: anywhere; }
	.mark-hint { margin: 0; font-size: 0.85rem; color: var(--text2); }
	.mark-error { margin: 0; font-size: 0.85rem; color: #ef4444; }
	.mark-feedback {
		position: fixed;
		bottom: 1rem;
		left: 50%;
		transform: translateX(-50%);
		max-width: calc(100% - 2rem);
		padding: 0.65rem 1rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg);
		color: var(--text);
		box-shadow: 0 4px 20px rgba(0, 0, 0, 0.18);
		overflow-wrap: anywhere;
		z-index: 150;
	}
	.screen {
		height: 100dvh;
		background: var(--bg);
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.content {
		flex: 1;
		overflow-x: hidden;
		overflow-y: auto;
		-webkit-overflow-scrolling: touch;
		padding-bottom: 1rem;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.25rem 1rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
		gap: 0.5rem;
		overflow-x: auto;
		scrollbar-width: none;
		flex-wrap: nowrap;
	}
	header::-webkit-scrollbar { display: none; }

	/* Sheet row */
	.sheet-row { gap: 0.5rem; }
	.sheet-icon { font-size: 1.1rem; flex-shrink: 0; }
	.header-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-shrink: 0;
	}
	.icon-btn {
		background: none;
		border: none;
		font-size: 1.3rem;
		cursor: pointer;
		padding: 0.15rem 0.2rem;
		color: var(--text);
		flex-shrink: 0;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}
	.nav-bar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--bg2);
	}
	.nav-up {
		background: var(--bg);
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.35rem 0.85rem;
		font-size: 0.9rem;
		color: var(--text);
		cursor: pointer;
	}
	.nav-action {
		background: var(--accent);
		border: none;
		border-radius: 8px;
		padding: 0.35rem 0.85rem;
		font-size: 0.9rem;
		font-weight: 600;
		color: #fff;
		cursor: pointer;
	}
	.nav-action.filter-btn {
		margin-left: auto;
		background: var(--bg2);
		color: var(--text);
		border: 1px solid var(--border);
	}
	.nav-action.filter-btn.filter-active {
		color: var(--accent);
		border-color: var(--accent);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: var(--item-spacing, 8px) 1rem;
		border-bottom: 1px solid var(--border);
		transition: background 0.15s, opacity 0.15s;
		position: relative;
		line-height: var(--row-line-height, normal);
	}
	.folder-row, .list-row {
		padding-left: 9px;
	}
	.folder-row::before, .list-row::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 5px;
		background: var(--row-color, transparent);
		border-radius: 0 3px 3px 0;
	}
	.row.drag-source { opacity: 0.4; }
	.row.drag-above { background: var(--bg3); box-shadow: inset 0 2px 0 var(--accent); }
	.row.drag-below { background: var(--bg3); box-shadow: inset 0 -2px 0 var(--accent); }
	.row.done .row-name { text-decoration: line-through; color: var(--text2); opacity: 0.55; }
	.row.done .check-circle { opacity: 0.55; }
	.row.done .fav-btn { opacity: 0.55; }
	.row.done .drag-handle { opacity: 0.55; }
	.row.archived .row-name { font-style: italic; opacity: 0.6; }
	.row.archived .check-circle { opacity: 0.6; }
	.row.archived .fav-btn { opacity: 0.6; }
	.row.archived .drag-handle { opacity: 0.6; }

	.row.cursored {
		background-color: var(--bg2);
		outline: 2px solid var(--accent);
		outline-offset: -2px;
		border-radius: 4px;
	}

	.path-through-hint { color: var(--accent); font-size: 0.85em; opacity: 0.7; }
	/* ── Pinned items bar ────────────────────────────────────────────────────── */
	.pin-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 1rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
	}
	.pin-label { font-size: 1rem; flex-shrink: 0; }
	.pin-chip {
		background: none;
		border: 1px solid var(--accent);
		border-radius: 999px;
		padding: 0.2rem 0.65rem;
		font-size: 0.82rem;
		color: var(--accent);
		cursor: pointer;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 220px;
	}
	.pin-chip:hover { background: color-mix(in srgb, var(--accent) 10%, transparent); }
	.pin-chip.pin-chip-checked {
		text-decoration: line-through;
		opacity: 0.6;
	}
	.pin-chip-list {
		font-size: 0.75em;
		opacity: 0.75;
	}
	/* ── Favourites bar ────────────────────────────────────────────────────────── */
	.fav-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 1rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
	}
	/* ── Tags bar ───────────────────────────────────────────────────────────────── */
	.tags-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
		padding: 0.35rem 1rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
	}
	.tags-label {
		color: var(--text2);
		font-size: 0.85rem;
		font-weight: 700;
		flex-shrink: 0;
	}
	.tags-chip {
		background: none;
		border: 1px solid var(--accent);
		border-radius: 999px;
		padding: 0.15rem 0.6rem;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--accent);
		cursor: pointer;
		white-space: nowrap;
	}
	.tags-chip:hover { background: color-mix(in srgb, var(--accent) 12%, transparent); }
	.tags-chip.tags-chip-active {
		background: var(--accent);
		color: #fff;
	}
	.tag-filter-empty {
		padding: 1.25rem 1.5rem;
		color: var(--text2);
		font-size: 0.9rem;
	}
	/* ── Tag pill (inline in folder/list names) ─────────────────────────────── */
	.tag-pill {
		display: inline-block;
		background: color-mix(in srgb, var(--pill-color, var(--accent)) 18%, transparent);
		color: var(--pill-color, var(--accent));
		border-radius: 999px;
		padding: 0 0.45em;
		font-size: 0.82em;
		font-weight: 600;
		white-space: nowrap;
		letter-spacing: 0.01em;
		cursor: pointer;
	}
	.fav-btn {
		background: none;
		border: none;
		font-size: 1.1rem;
		cursor: pointer;
		padding: 0;
		color: var(--text2);
		min-width: 28px;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.fav-btn.active { color: #f59e0b; }
	.check-circle {
		background: none;
		border: none;
		font-size: var(--row-icon-size, 1.3rem);
		cursor: pointer;
		margin: 0;
		padding: 0;
		flex-shrink: 0;
		min-width: max(1.15rem, var(--row-icon-size, 1.3rem));
		display: flex;
		align-items: center;
		justify-content: flex-start;
		color: var(--row-color, var(--accent));
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--row-color, var(--accent));
		flex-shrink: 0;
	}
	.row-name {
		flex: 1;
		background: none;
		border: none;
		text-align: left;
		font-size: 1rem;
		color: var(--text);
		cursor: pointer;
		padding: 0;
	}
	.list-wiki-badge {
		font-size: 0.85em;
		padding: 0 0.25rem;
		opacity: 0.85;
		cursor: pointer;
	}
	.row-actions {
		display: flex;
		gap: 0.25rem;
		align-items: center;
	}
	.row-actions button {
		background: none;
		border: none;
		font-size: 1rem;
		cursor: pointer;
		color: var(--text2);
		min-width: 40px;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0;
	}
	.drag-handle {
		cursor: grab;
		color: var(--text2);
		font-size: 1.1rem;
		user-select: none;
		-webkit-user-select: none;
		touch-action: none;
		min-width: 44px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: none;
		border: none;
		padding: 0;
	}
	.drag-handle:active { color: var(--accent); }
	.rename-wrap {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.4rem;
		background: var(--bg2);
		border: 1px solid var(--accent);
		border-radius: 8px;
	}
	.rename-input {
		width: 100%;
		border: 1px solid var(--accent);
		border-radius: 6px;
		padding: 0.3rem 0.5rem;
		font-size: 1rem;
		background: var(--bg);
		color: var(--text);
		box-sizing: border-box;
	}
	.rename-actions {
		display: flex;
		gap: 0.4rem;
	}
	.rename-ok, .rename-cancel {
		flex: 1;
		padding: 0.3rem;
		border-radius: 6px;
		border: none;
		font-size: 1rem;
		cursor: pointer;
	}
	.rename-ok { background: var(--accent); color: #fff; }
	.rename-cancel { background: var(--bg); color: var(--text); border: 1px solid var(--border, #ccc); }

	.modal-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0,0,0,0.4);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 50;
		padding: 1rem;
	}
	.modal {
		background: var(--bg);
		border-radius: 16px;
		padding: 1.5rem;
		width: 100%;
		max-width: 340px;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.modal h2 { margin: 0; font-size: 1.1rem; }
	.modal input {
		padding: 0.7rem 0.9rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		font-size: 1rem;
		background: var(--bg2);
		color: var(--text);
	}
	.modal-actions {
		display: flex;
		gap: 0.5rem;
	}
	.modal-actions button {
		flex: 1;
		padding: 0.7rem;
		border: none;
		border-radius: 10px;
		font-size: 0.95rem;
		font-weight: 600;
		cursor: pointer;
	}
	.modal-actions button:first-child {
		background: var(--accent);
		color: #fff;
	}
	.modal-actions button:last-child {
		background: var(--bg3);
		color: var(--text);
	}
	.date-shortcuts {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex-wrap: wrap;
	}
	.date-shortcuts-label {
		font-size: 0.8rem;
		color: var(--text2);
		margin-right: 0.1rem;
	}
	.date-shortcuts button {
		padding: 0.3rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg2);
		color: var(--text);
		font-size: 0.82rem;
		cursor: pointer;
		line-height: 1.3;
	}
	.date-shortcuts button.active {
		background: var(--accent);
		color: #fff;
		border-color: var(--accent);
	}
	.type-toggle {
		display: flex;
		border: 1px solid var(--border);
		border-radius: 10px;
		overflow: hidden;
	}
	.type-toggle button {
		flex: 1;
		padding: 0.6rem;
		border: none;
		background: var(--bg2);
		color: var(--text);
		font-size: 0.9rem;
		cursor: pointer;
	}
	.type-toggle button.active {
		background: var(--accent);
		color: #fff;
	}
	.empty-prompt {
		text-align: center;
		padding: 2rem 1rem;
		color: var(--text2);
	}
	.empty-prompt-actions {
		display: flex;
		justify-content: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.empty-prompt button {
		margin-top: 0.75rem;
		padding: 0.7rem 1.5rem;
		background: var(--accent);
		color: #fff;
		border: none;
		border-radius: 10px;
		font-size: 0.95rem;
		cursor: pointer;
	}
	.tag-strip {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
		background: color-mix(in srgb, var(--accent) 12%, var(--bg2));
		border-bottom: 1px solid var(--border);
		font-size: 0.82rem;
		color: var(--text2);
	}
	.tag-strip span { flex: 1; }
	.tag-strip button {
		background: none;
		border: none;
		font-size: 1rem;
		color: var(--text2);
		cursor: pointer;
		padding: 0.25rem;
		min-width: 32px;
		min-height: 32px;
	}
	/* ── Search ───────────────────────────────────────────────────────────────── */
	.icon-btn.search-active { color: var(--accent); }
	.search-btn { flex-shrink: 0; }
	.header-left {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-shrink: 0;
	}
	.search-bar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
	}
	.search-unchecked-btn {
		background: none;
		border: 1px solid var(--border);
		border-radius: 8px;
		font-size: 1.1rem;
		cursor: pointer;
		color: var(--text2);
		padding: 0.25rem 0.4rem;
		min-height: 44px;
		display: flex;
		align-items: center;
		flex-shrink: 0;
	}
	.search-unchecked-active {
		color: var(--accent);
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.search-input {
		flex: 1;
		min-width: 0;
		border: 1px solid var(--border);
		border-radius: 10px;
		padding: 0.5rem 0.75rem;
		font-size: 1rem;
		background: var(--bg);
		color: var(--text);
		outline: none;
	}
	.search-input:focus { border-color: var(--accent); }
	.search-mode { color: var(--text2); font-size: 0.8rem; font-weight: 600; }
	.search-clear {
		background: none;
		border: none;
		font-size: 1.1rem;
		cursor: pointer;
		color: var(--text2);
		padding: 0.25rem;
		min-width: 32px;
		min-height: 44px;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.search-empty {
		text-align: center;
		padding: 2rem 1rem;
		color: var(--text2);
		font-size: 0.95rem;
	}
	.content.search-fullscreen {
		position: fixed;
		inset: 0;
		z-index: 60;
		background: var(--bg);
		padding-top: env(safe-area-inset-top);
		padding-bottom: env(safe-area-inset-bottom);
	}
	.search-group-title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
	.search-fullscreen-anchor {
		position: sticky;
		top: 0;
		z-index: 2;
		height: 0;
	}
	.search-fullscreen-btn {
		position: absolute;
		top: 0;
		right: 0.25rem;
		width: 2.5rem;
		height: 2.25rem;
		padding: 0;
		border: none;
		background: none;
		color: var(--text);
		font-size: 1.15rem;
		line-height: 1;
		cursor: pointer;
	}
	.search-group-header {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		position: sticky;
		top: 0;
		z-index: 1;
		box-sizing: border-box;
		min-height: 2.25rem;
		padding: 0.45rem 3rem 0.45rem 1rem;
		background: var(--bg2, var(--bg));
		border-bottom: 1px solid var(--border);
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--text);
	}
	.search-group-count { font-weight: 400; color: var(--text2); }
	.search-result-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		padding: 0.65rem 1rem;
		border: none;
		border-bottom: 1px solid var(--border);
		background: none;
		text-align: left;
		cursor: pointer;
		min-height: 52px;
	}
	.search-result-row:active { background: var(--bg2); }
	.result-icon { font-size: 1.1rem; flex-shrink: 0; }
	.result-info {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.result-name {
		font-size: 1rem;
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.result-done {
		text-decoration: line-through;
		color: var(--text2);
		opacity: 0.55;
	}
	.result-path {
		font-size: 0.78rem;
		color: var(--text2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.result-kind-badge {
		font-size: 0.7rem;
		color: var(--accent);
		border: 1px solid var(--accent);
		border-radius: 99px;
		padding: 0.1rem 0.4rem;
		flex-shrink: 0;
		white-space: nowrap;
	}
	/* ── Reports dropdown ────────────────────────────────────────────────────── */
	.reports-wrap {
		position: relative;
	}
	.reports-menu {
		position: fixed;
		top: 52px;
		right: 52px;
		background: var(--bg);
		border: 1px solid var(--border);
		border-radius: 12px;
		box-shadow: 0 4px 24px rgba(0,0,0,0.18);
		min-width: 180px;
		max-height: calc(100dvh - 64px);
		z-index: 90;
		overflow-y: auto;
	}
	.reports-header {
		padding: 0.55rem 1rem 0.35rem;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--text2);
		text-transform: uppercase;
		letter-spacing: 0.05em;
		border-bottom: 1px solid var(--border);
	}
	.reports-item {
		display: block;
		width: 100%;
		background: none;
		border: none;
		text-align: left;
		padding: 0.8rem 1rem;
		font-size: 0.95rem;
		color: var(--text);
		cursor: pointer;
		border-bottom: 1px solid var(--border);
	}
	.reports-item:last-child { border-bottom: none; }
	.reports-item:hover { background: var(--bg2); }
	.reports-link { text-decoration: none; }
	.query-report-row { display: flex; align-items: center; border-bottom: 1px solid var(--border); padding-inline-end: 0.3rem; }
	.query-report-row .reports-item { min-width: 0; overflow-wrap: anywhere; border-bottom: 0; }
	.reports-item-split {
		display: flex;
		align-items: center;
		gap: 0;
		position: relative;
		padding: 0.8rem 0.6rem;
	}
	.reports-item-split::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 20%;
		bottom: 20%;
		width: 1px;
		background: var(--border);
		pointer-events: none;
	}
	.split-left-zone, .split-right-zone {
		flex-shrink: 0;
		font-size: 0.8em;
		opacity: 0.5;
		width: 1.4em;
		text-align: center;
	}
	.split-name {
		flex: 1;
		text-align: center;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* ── Smart folder assign dialog ──────────────────────────────────────────── */
	.sf-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0,0,0,0.5);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 100;
		padding: 1rem;
	}
	.sf-dialog {
		background: var(--bg);
		border-radius: 16px;
		padding: 1.25rem;
		max-width: 320px;
		width: 100%;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.sf-title {
		font-size: 1rem;
		font-weight: 700;
		margin-bottom: 0.1rem;
	}
	.sf-folder-name {
		font-size: 0.9rem;
		color: var(--text2);
		margin-bottom: 0.25rem;
	}
	.sf-section {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--text2);
		text-transform: uppercase;
		letter-spacing: 0.05em;
		margin-top: 0.25rem;
	}
	.sf-list {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.sf-opt-row {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}
	.sf-opt {
		flex: 1;
		background: none;
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.55rem 0.75rem;
		text-align: left;
		font-size: 0.9rem;
		color: var(--text);
		cursor: pointer;
	}
	.sf-del-btn, .sf-settings-btn {
		background: none;
		border: none;
		cursor: pointer;
		font-size: 1rem;
		color: var(--text);
		padding: 0.3rem;
		min-width: 32px;
		min-height: 36px;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 6px;
	}
	.sf-del-btn { color: #ef4444; }
	.sf-del-btn:hover { background: color-mix(in srgb, #ef4444 12%, transparent); }
	.sf-settings-btn:hover { background: var(--bg3); }
	.sf-settings {
		width: min(320px, calc(100% - 2rem));
		max-width: none;
		margin: auto;
		padding: 0;
		border: none;
		border-radius: 16px;
		background: var(--bg);
		color: var(--text);
	}
	.sf-settings::backdrop { background: rgba(0,0,0,0.5); }
	.sf-settings-option { display: flex; align-items: center; gap: 0.5rem; }
	.sf-settings-actions { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.5rem; }
	.sf-settings-actions .sf-close { margin-top: 0; }
	.sf-opt.sf-opt-active {
		border-color: var(--accent);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 8%, transparent);
	}
	.sf-new-row {
		display: flex;
		gap: 0.4rem;
	}
	.sf-input {
		flex: 1;
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 0.5rem 0.65rem;
		font-size: 0.9rem;
		background: var(--bg2);
		color: var(--text);
	}
	.sf-add-btn {
		background: var(--accent);
		color: #fff;
		border: none;
		border-radius: 8px;
		padding: 0.5rem 0.85rem;
		font-size: 0.9rem;
		font-weight: 600;
		cursor: pointer;
	}
	.sf-add-btn:disabled { opacity: 0.4; cursor: default; }
	.sf-close {
		background: var(--bg3);
		border: none;
		border-radius: 10px;
		padding: 0.7rem;
		font-size: 0.95rem;
		font-weight: 600;
		cursor: pointer;
		color: var(--text);
		margin-top: 0.25rem;
	}

	.system-status {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin-left: 0.25rem;
		padding: 2px;
		background: transparent;
	}

	/* ── Quick Add & Universal input bar ──────────────────────────── */
	.icon-btn.quick-add-active { color: var(--accent); }
	.quick-add-btn { flex-shrink: 0; }
	.universal-bar {
		padding: 0.5rem 0.75rem 0.4rem;
		border-bottom: 1px solid var(--border);
		background: var(--bg2);
		flex-shrink: 0;
	}
	.universal-row {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.input-wrap {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.universal-input {
		width: 100%;
		padding: 0.6rem 2.2rem 0.6rem 0.8rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		font-size: 1rem;
		background: var(--bg);
		color: var(--text);
		outline: none;
		box-sizing: border-box;
		resize: none;
		overflow: hidden;
		min-height: 2.5rem;
		line-height: 1.4;
		font-family: inherit;
	}
	.universal-input:focus { border-color: var(--accent); }
	.universal-input.has-toggle { padding-right: 2.8rem; }
	.type-toggle-btn {
		position: absolute;
		right: 0.3rem;
		top: 0.35rem;
		background: var(--bg2);
		border: 1px solid var(--border);
		border-radius: 6px;
		color: var(--text2);
		font-size: 1.1rem;
		cursor: pointer;
		padding: 0.2rem 0.4rem;
		line-height: 1.2;
		white-space: nowrap;
	}
	.type-toggle-btn.is-note {
		color: var(--accent);
		border-color: var(--accent);
		background: transparent;
	}
	.tag-autocomplete {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		padding: 0.4rem 0.2rem 0.2rem;
	}
	.tag-ac-item {
		background: var(--accent-subtle, rgba(99, 102, 241, 0.1));
		color: var(--accent);
		border: 1px solid var(--accent);
		border-radius: 12px;
		padding: 0.15rem 0.55rem;
		font-size: 0.8rem;
		font-weight: 500;
		cursor: pointer;
	}
	.quick-add-toast {
		font-size: 0.82rem;
		color: var(--accent);
		padding: 0.25rem 0.3rem 0.1rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
</style>
