<script lang="ts">
	import { docState, commitState, undoLastAction, canUndo, getUndoCount, exitCommitView, getDoc } from '$lib/yjsStore.svelte';
	import { readItemRichText } from '$lib/noteText';
	import { onDestroy, tick, untrack } from 'svelte';
	import { buildItemTreeOrder, getCompletedNoteIds, hideCollapsedDescendants, collapsedAncestorIds, type TreeItem } from '$lib/hierarchy';
	import {
		readItems,
		setItemCollapsed,
		readAllItems,
		readLists,
		readFolders,
		createItem,
		createItemsBatch,
		createItemsFromExport,
		updateItem,
		setItemCancelled,
		readAddMode,
		saveAddMode,
		deleteItemCascade,
		deleteItemsBatch,
		setItemsChecked,
		setItemCheckboxState,
		clearItemCheckboxes,
		isItemDone,
		createList,
		updateList,
		reorderSiblings,
		reparentItems,
		moveItemsToDestination,
		moveItemsKeepingFolders,
		readListFolders,
		createListFolder,
		updateListFolder,
		deleteListEntries,
		isListEffectivelyArchived,
		toggleFavourite,
		buildFavouriteEntries,
		readFavouriteFolders,
		favouriteShortcutsInTreeOrder,
		type Item,
		type ExportedItem,
		type ListMeta,
		type Folder,
		type FilterView,
		type ListFolder
	} from '$lib/data';
	import { clipboardEntries, listFolderDescendants, listFolderPath, listFolderPathLabel, listRows, type ClipboardEntry } from '$lib/listFolders';
	import FavouriteDestinationPicker from './FavouriteDestinationPicker.svelte';
	import { settings } from '$lib/settings.svelte';
	import { extractTags, splitWithTags, type NameSegment } from '$lib/tags';
	import { billSections, findBillSections, type BillSection } from '$lib/billsInclude';
	import { calendarSections, calendarLine, findCalendarSections, type CalendarSection } from '$lib/calendarInclude';
	import { simpleTodoPageUrl } from '$lib/simpleTodo';
	import IncludeCheckbox from './IncludeCheckbox.svelte';
	import IncludeText from './IncludeText.svelte';
	import { findIncludeTokens } from '$lib/includeTokens';
	import type { CalendarInlineEntry, IncludeView } from '$lib/includeView';
	import { base } from '$app/paths';
	import BillsInclude from './BillsInclude.svelte';
	import CalendarInclude from './CalendarInclude.svelte';
	import { importNameKey, parseClipboardTodos } from '$lib/importText';
	import { DEFAULT_MARK_NAME, readDestinationMarks, getDestinationMark, setDestinationMark } from '$lib/destinationMarks';
	import { planListEntryMove, resolveMarkedItemDestination, type ItemMoveDestination } from '$lib/itemMove';
	import NumericKeypad from './NumericKeypad.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import FavouritesBar from './FavouritesBar.svelte';
	import RowMenu, { type MenuItem } from './RowMenu.svelte';
	import InfoDialog from './InfoDialog.svelte';
	import CopyLinkDialog from './CopyLinkDialog.svelte';
	import FullScreenEditor from './FullScreenEditor.svelte';
	import Breadcrumb, { type BreadcrumbItem } from './Breadcrumb.svelte';
	import WikiModal from './WikiModal.svelte';
	import { readWikiPage } from '$lib/wiki/data';
	import { slugifyWikiPage } from '$lib/wiki/dokuwiki';
	import { itemBadge, markItem, retryItem, setNewPage, stopItem, isConfigured, openTokenDialog, promptForTokenIfMissing, type ItemBadge } from '$lib/dokuwikiClient.svelte';

	let {
		listId,
		orderedLists = [],
		highlightItemId = null,
		onReturnNearby = undefined,
		onOpenNearby = undefined,
		onHome,
		onOpenList,
		onOpenFavouritesOrder = undefined,
		favouriteFolderId = $bindable(null),
		savedSearch = null,
		onRestoreSearch = undefined,
		onTagClick = undefined,
		onNavigateTo = undefined,
		listFolderId = $bindable(null),
		onOpenItem = undefined
	}: {
		listId: string;
		orderedLists?: { id: string; name: string }[];
		highlightItemId?: string | null;
		onReturnNearby?: () => void;
		onOpenNearby?: () => void;
		onHome: () => void;
		onOpenList: (id: string) => void;
		onOpenFavouritesOrder?: () => void;
		favouriteFolderId?: string | null;
		savedSearch?: string | null;
		onRestoreSearch?: () => void;
		onTagClick?: (tag: string) => void;
		onNavigateTo?: (folderId: string | null) => void;
		/** The folder inside this list that is open; null is the list root. */
		listFolderId?: string | null;
		onOpenItem?: (listId: string, itemId: string) => void;
	} = $props();

	let showUndoConfirm = $state(false);
	let browseView = $state(false);

	// Every item in the list, including items inside its folders.
	let listItems = $derived.by(() => {
		void docState.version;
		try { return readItems(listId); } catch { return [] as Item[]; }
	});
	let listFolders = $derived.by(() => {
		void docState.version;
		try { return readListFolders(listId); } catch { return [] as ListFolder[]; }
	});
	const listFoldersById = $derived(new Map(listFolders.map((folder) => [folder.id, folder])));
	// A folder that was moved to another list or deleted falls back to the list root.
	const viewFolderId = $derived(listFolderId !== null && listFoldersById.has(listFolderId) ? listFolderId : null);
	const viewFolder = $derived(viewFolderId ? listFoldersById.get(viewFolderId) ?? null : null);
	// Items in the open view: counts, totals, filters and bulk actions use these.
	let items = $derived(listItems.filter((item) => (item.listFolderId ?? null) === viewFolderId));
	const viewFolders = $derived(listFolders.filter((folder) => folder.parentId === viewFolderId));
	// Items in the open view and every folder below it.
	const viewSubtreeItems = $derived.by(() => {
		if (viewFolderId === null) return listItems;
		const folderIds = listFolderDescendants(listFolders, [viewFolderId]);
		return listItems.filter((item) => item.listFolderId != null && folderIds.has(item.listFolderId));
	});
	function openListFolder(id: string | null) {
		listFolderId = id;
	}
	function openItem(item: Item) {
		if (onOpenItem) onOpenItem(item.listId, item.id);
		else onOpenList(item.listId);
	}
	// Recomputed on any document change, so settings and subnote edits show.
	const dokuwikiBadges = $derived.by(() => {
		void docState.version;
		const badges = new Map<string, ItemBadge>();
		for (const item of items) {
			if (!item.dokuwiki) continue;
			const badge = itemBadge(item.id);
			if (badge) badges.set(item.id, badge);
		}
		return badges;
	});
	let listMeta = $derived.by(() => {
		void docState.version;
		try { return readLists().find((l) => l.id === listId) ?? null; } catch { return null; }
	});
	const listExists = $derived(listMeta !== null);
	const canEditList = $derived(listExists && !commitState.isHistorical);
	$effect(() => {
		if (listExists && listFolderId !== null && viewFolderId === null) untrack(() => { listFolderId = null; });
	});
	let allListFolders = $derived.by(() => {
		void docState.version;
		try { return readListFolders(); } catch { return [] as ListFolder[]; }
	});

	let allLists = $derived.by(() => {
		void docState.version;
		try { return readLists(); } catch { return []; }
	});
	let allFolders = $derived.by(() => {
		void docState.version;
		try { return readFolders(); } catch { return []; }
	});
	let currentFolder = $derived(listMeta ? (allFolders.find((f) => f.id === listMeta.folderId) ?? null) : null);
	// Named checkboxes configured on the current list's folder — empty = legacy single checkbox.
	let folderCheckboxes = $derived(currentFolder?.checkboxes ?? []);
	let folderDefaultItems = $derived(currentFolder?.defaultItems ?? []);
	function isChecked(item: Item, checkboxId: string): boolean {
		return !!item.checks[checkboxId];
	}
	function toggleItemCheckbox(item: Item, checkboxId: string) {
		if (!canEditList) return;
		setItemCheckboxState(item.id, checkboxId, !isChecked(item, checkboxId));
	}
	function chipLabel(name: string): string {
		// Array.from (not .slice) so we don't cut a surrogate pair / emoji in half.
		return Array.from(name.trim()).slice(0, 2).join('').toUpperCase();
	}
	function isDone(item: Item): boolean {
		return isItemDone(item, currentFolder);
	}
	/** Whether ANY checkbox is checked on this item — used for "is there
	 *  anything to uncheck" (bulkUncheck clears every named checkbox, not just
	 *  the done-determining last one, so its visibility must match that, not
	 *  isDone()). */
	function hasAnyChecked(item: Item): boolean {
		if (folderCheckboxes.length > 0) {
			return folderCheckboxes.some((c) => isChecked(item, c.id));
		}
		return item.checked;
	}
	/** Quick "mark done" toggle used where there's no room for individual chips
	 *  (e.g. the pinned-items bar) — toggles the last (done-determining) named
	 *  checkbox, or the legacy checked flag if the folder has none configured. */
	function toggleDone(item: Item) {
		if (!canEditList) return;
		// A cancelled todo reopens rather than becoming done.
		if (item.cancelled) { setItemCancelled(item.id, false); return; }
		if (folderCheckboxes.length > 0) {
			toggleItemCheckbox(item, folderCheckboxes[folderCheckboxes.length - 1].id);
		} else {
			toggleCheck(item);
		}
	}
	/** Converting an item to a heading should clear ALL done-state — including
	 *  any named-checkbox state — so it doesn't silently reappear if the item
	 *  is later turned back into a regular item. */
	function makeHeading(item: Item) {
		if (!canEditList) return;
		// The shared tree renderer retains descendants when their parent becomes a heading.
		if (folderCheckboxes.length > 0) {
			clearItemCheckboxes([item.id], folderCheckboxes.map((c) => c.id));
		}
		updateItem(item.id, { heading: true, checked: false, price: null, qty: null });
	}
	function doneLabel(item: Item): string {
		if (item.cancelled) return '✕';
		if (folderCheckboxes.length > 0) {
			const names = folderCheckboxes.filter((c) => isChecked(item, c.id)).map((c) => c.name);
			return names.length > 0 ? `✓(${names.join(',')})` : '';
		}
		return item.checked ? '✓' : '';
	}
	const favouriteEntries = $derived.by(() => {
		void docState.version;
		return buildFavouriteEntries(allFolders, allLists, readFavouriteFolders());
	});
	const favouriteItems = $derived(favouriteShortcutsInTreeOrder(favouriteEntries));
	function getFavouritePosition() {
		return favouriteItems.findIndex((favourite) => favourite.type === 'list' && favourite.item.id === listId) + 1;
	}
	const favouritePosition = $derived(getFavouritePosition());
	function getFavouriteTarget(direction: -1 | 1) {
		const lists = favouriteItems.filter((favourite) => favourite.type === 'list');
		const count = lists.length;
		if (count === 0) return null;
		const current = lists.findIndex((favourite) => favourite.item.id === listId);
		const index = current === -1
			? (direction === 1 ? 0 : count - 1)
			: (current + direction + count) % count;
		const target = lists[index];
		return target.item.id === listId ? null : target;
	}
	const previousFavourite = $derived(getFavouriteTarget(-1));
	const nextFavourite = $derived(getFavouriteTarget(1));
	function navigateFavourite(direction: -1 | 1) {
		const target = getFavouriteTarget(direction);
		if (!target) return;
		onOpenList(target.item.id);
	}
	let allItemsAll = $derived.by(() => {
		void docState.version;
		try { return readAllItems(); } catch { return [] as Item[]; }
	});

	let allPinnedItems = $derived.by(() => {
		try {
			const activeLists = new Set(allLists.filter((l) => !isListEffectivelyArchived(l, allFolders)).map((l) => l.id));
			return allItemsAll.filter((i) => i.pinned && activeLists.has(i.listId));
		} catch { return []; }
	});

	// Search results and item links open the folder that holds the item.
	$effect(() => {
		const itemId = highlightItemId;
		void listId;
		if (!itemId) return;
		// Only a new highlight moves the view. Later edits must not pull the
		// user back after they navigate to another folder.
		untrack(() => {
			const item = listItems.find((entry) => entry.id === itemId);
			if (item && (item.listFolderId ?? null) !== listFolderId) listFolderId = item.listFolderId ?? null;
		});
	});

	$effect(() => {
		const itemId = highlightItemId;
		void viewFolderId;
		if (itemId) {
			let cancelled = false;
			tick().then(() => {
				if (cancelled) return;
				const el = document.querySelector(`[data-item-id="${itemId}"]`);
				el?.scrollIntoView({ behavior: 'instant', block: 'center' });
			});
			return () => { cancelled = true; };
		}
	});

	// ── Breadcrumb ────────────────────────────────────────────────────────────────
	let breadcrumbItems = $derived.by((): BreadcrumbItem[] => {
		const home: BreadcrumbItem = { label: 'Home', home: true, onNavigate: onHome, href: '#' };
		if (!listMeta) return [home];
		const folders: BreadcrumbItem[] = [];
		const folderIds: string[] = [];
		const visited = new Set<string>();
		let fid: string | null = listMeta.folderId;
		while (fid !== null) {
			if (visited.has(fid)) break;
			visited.add(fid);
			const f = allFolders.find((x) => x.id === fid);
			if (!f) break;
			folders.unshift({ label: f.name, onNavigate: () => onNavigateTo?.(f.id) });
			folderIds.unshift(f.id);
			fid = f.parentId;
		}
		// Each folder crumb's hash is the folder path from the root down to it.
		folders.forEach((crumb, index) => {
			crumb.href = '#f/' + folderIds.slice(0, index + 1).join('/');
		});
		const path = listFolderPath(listFoldersById, viewFolderId);
		if (path.length === 0) return [home, ...folders, { label: listMeta.name }];
		return [
			home,
			...folders,
			{ label: listMeta.name, onNavigate: () => openListFolder(null), href: `#l/${listId}` },
			...path.slice(0, -1).map((folder): BreadcrumbItem => ({ label: folder.name, onNavigate: () => openListFolder(folder.id), href: `#l/${listId}/${folder.id}` })),
			{ label: path[path.length - 1].name }
		];
	});

	let cursorMemory = $state<Record<string, string>>(
		(typeof sessionStorage !== 'undefined')
			? (function(){ try { return JSON.parse(sessionStorage.getItem('pnl-cursor-memory') || '{}'); } catch { return {}; } })()
			: {}
	);

	let journalMode = $derived(listMeta?.journalMode ?? false);

	function toggleJournalMode() {
		if (canEditList && listMeta) {
			updateList(listId, { journalMode: !(listMeta.journalMode ?? false) });
		}
	}

	function formatJournalDate(dateStr: string) {
		const d = new Date(dateStr);
		return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	$effect(() => {
		if (typeof sessionStorage !== 'undefined') {
			sessionStorage.setItem('pnl-cursor-memory', JSON.stringify(cursorMemory));
		}
	});

	let activeCursorId = $derived(cursorMemory[listId] || null);

	function handleGlobalKeydown(e: KeyboardEvent) {
		// Do not trigger global shortcuts if the user is typing in an input
		if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable)) return;
		if (fullScreenNoteItem !== null) return;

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

		if (combo === settings.keybindings?.['up'] || combo === settings.keybindings?.['down']) {
			if (shownTreeItems.length === 0) return;
			e.preventDefault();
			const dir = combo === settings.keybindings?.['up'] ? -1 : 1;
			let nextIdx = activeCursorIndex + dir;
			if (nextIdx < 0) nextIdx = shownTreeItems.length - 1;
			if (nextIdx >= shownTreeItems.length) nextIdx = 0;
			
			const nextId = shownTreeItems[nextIdx].item.id;
			cursorMemory[listId] = nextId;

			// Scroll into view
			tick().then(() => {
				document.getElementById('item-' + nextId)?.scrollIntoView({ block: 'nearest' });
			});
		} else if (combo === settings.keybindings?.['open']) {
			if (activeCursorIndex >= 0 && activeCursorIndex < shownTreeItems.length) {
				e.preventDefault();
				const item = shownTreeItems[activeCursorIndex].item;
				if (item.note && (item.fullScreen || commitState.isHistorical)) fullScreenNoteId = item.id;
				else startEditName(item);
			}
		}
	}

	// Sum in integer cents to avoid float accumulation (e.g. 0.1+0.2 = 0.300...04)
	const total = $derived(
		Math.round(items
			.filter((i) => !i.heading && !i.note)
			.reduce((s, i) => s + Math.round((i.price ?? 0) * (i.qty ?? 1) * 100), 0)) / 100
	);

	// ── URL + tag detection ──────────────────────────────────────────────────────
	type IncludePart = { type: 'bills'; value: BillSection; icon: boolean; wrap: boolean } | { type: 'calendar'; value: CalendarSection; icon: boolean; wrap: boolean };
	const billIncludes = $state<Record<string, { refresh: () => Promise<void>; sectionView: (section: BillSection) => IncludeView<string> } | undefined>>({});
	const calendarIncludes = $state<Record<string, { refresh: () => Promise<void>; sectionView: (section: CalendarSection) => IncludeView<CalendarInlineEntry> } | undefined>>({});
	const refreshingIncludes = $state<Record<string, boolean>>({});

	async function triggerRefreshInclude(key: string, refreshFn?: () => Promise<void>) {
		if (!refreshFn || refreshingIncludes[key]) return;
		refreshingIncludes[key] = true;
		const minDelay = new Promise((resolve) => setTimeout(resolve, 500));
		try {
			await Promise.all([refreshFn(), minDelay]);
		} finally {
			refreshingIncludes[key] = false;
		}
	}

	function activateItemName(event: KeyboardEvent) {
		if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.currentTarget instanceof HTMLElement) event.currentTarget.click();
	}

	function parseNameParts(name: string): (NameSegment | IncludePart)[] {
		return splitWithTags(name).flatMap((part): (NameSegment | IncludePart)[] => {
			if (part.type !== 'text') return [part];
			const result: (NameSegment | IncludePart)[] = [];
			let last = 0;
			for (const token of findIncludeTokens(part.value)) {
				let include: IncludePart | undefined;
				const text = part.value.slice(token.index, token.index + token.length);
				if (token.type === 'bills') {
					const section = findBillSections(text)[0];
					if (section) include = { type: 'bills', value: section, icon: token.icon, wrap: token.wrap };
				} else {
					const section = findCalendarSections(text)[0];
					if (section) include = { type: 'calendar', value: section, icon: token.icon, wrap: token.wrap };
				}
				if (!include) continue;
				if (token.index > last) result.push({ type: 'text', value: part.value.slice(last, token.index) });
				result.push(include);
				last = token.index + token.length;
			}
			if (last < part.value.length) result.push({ type: 'text', value: part.value.slice(last) });
			return result;
		});
	}

	function alignIncludes(node: HTMLElement) {
		const sibling = node.previousElementSibling;
		if (!(sibling instanceof HTMLElement)) {
			console.error('Cannot align includes: item row is missing.');
			return;
		}
		const row: HTMLElement = sibling;
		let name: HTMLElement | null = null;
		const resizeObserver = new ResizeObserver(align);
		function align() {
			const currentName = row.querySelector<HTMLElement>('.item-name');
			if (currentName !== name) {
				if (name) resizeObserver.unobserve(name);
				name = currentName;
				if (name) resizeObserver.observe(name);
			}
			if (name) node.style.paddingLeft = `${Math.max(0, name.getBoundingClientRect().left - node.getBoundingClientRect().left)}px`;
		}
		const mutationObserver = new MutationObserver(align);
		mutationObserver.observe(row, { childList: true, subtree: true });
		resizeObserver.observe(row);
		resizeObserver.observe(node);
		align();
		return { destroy: () => { resizeObserver.disconnect(); mutationObserver.disconnect(); } };
	}

	// ── All tags (for autocomplete) ───────────────────────────────────────────────
	const allTags = $derived.by(() => {
		const set = new Set<string>();
		for (const item of items) extractTags(item.name).forEach((t) => set.add(t));
		for (const list of allLists) extractTags(list.name).forEach((t) => set.add(t));
		for (const folder of allFolders) extractTags(folder.name).forEach((t) => set.add(t));
		return [...set].sort();
	});

	// ── Tag autocomplete ──────────────────────────────────────────────────────────
	let tagSuggestions = $state<string[]>([]);

	function updateTagSuggestions() {
		if (!universalInputEl) { tagSuggestions = []; return; }
		const pos = universalInputEl.selectionStart ?? 0;
		const before = universalValue.slice(0, pos);
		const m = before.match(/#(\w*)$/);
		if (m) {
			const prefix = m[1].toLowerCase();
			tagSuggestions = allTags.filter((t) => t.startsWith(prefix) && t !== prefix).slice(0, 6);
		} else {
			tagSuggestions = [];
		}
	}

	function applyTagSuggestion(tag: string) {
		if (!universalInputEl) return;
		const pos = universalInputEl.selectionStart ?? universalValue.length;
		const before = universalValue.slice(0, pos);
		const after = universalValue.slice(pos);
		const newBefore = before.replace(/#\w*$/, '#' + tag);
		universalValue = newBefore + after;
		tagSuggestions = [];
		tick().then(() => {
			if (universalInputEl) {
				universalInputEl.selectionStart = universalInputEl.selectionEnd = newBefore.length;
				universalInputEl.focus();
			}
		});
	}

	// ── Tree order (subtasks / subnotes) ──────────────────────────────────────────
	const treeItems = $derived(buildItemTreeOrder(items));
	const completedNoteIds = $derived(getCompletedNoteIds(items, isDone));
	const filterView = $derived<FilterView>(viewFolder ? viewFolder.filterView : listMeta?.filterView ?? 'all');
	const filteredTreeItems = $derived(
		filterView === 'all'
			? treeItems
			: (() => {
				const visibleIds = new Set<string>();
				for (const { item } of treeItems) {
					if (item.id === highlightItemId || item.heading || (item.note && item.parentId === null) || (!item.note && !item.heading && (filterView === 'checked' ? isDone(item) : !isDone(item)))) {
						visibleIds.add(item.id);
					}
				}
				for (const { item } of treeItems) {
					if (item.note && item.parentId !== null && visibleIds.has(item.parentId)) {
						visibleIds.add(item.id);
					}
				}
				return treeItems.filter(({ item }) => visibleIds.has(item.id));
			})()
	);
	// ── Collapsed tasks and notes ────────────────────────────────────────────
	// Saved on the item (synced, not in undo). Read-only views fold locally only.
	let collapseOverrides = $state<Record<string, boolean>>({});
	$effect(() => { void listId; void commitState.isHistorical; collapseOverrides = {}; });
	const itemsById = $derived(new Map(items.map((item) => [item.id, item])));
	function isCollapsed(id: string): boolean {
		return collapseOverrides[id] ?? itemsById.get(id)?.collapsed === true;
	}
	function setCollapsed(id: string, collapsed: boolean) {
		if (canEditList) {
			delete collapseOverrides[id];
			setItemCollapsed(id, collapsed);
		} else {
			collapseOverrides[id] = collapsed;
		}
	}
	// A toggle only appears when the current filter leaves a child to show.
	const collapsibleIds = $derived(new Set(filteredTreeItems.flatMap(({ item }) => {
		const parent = item.parentId === null ? undefined : itemsById.get(item.parentId);
		return parent && !parent.heading ? [parent.id] : [];
	})));
	const shownTreeItems = $derived(hideCollapsedDescendants(filteredTreeItems, items, isCollapsed));
	// Links, search results and adding a child reveal the target by unfolding its ancestors.
	$effect(() => {
		const targets: [string, boolean][] = [];
		if (highlightItemId) targets.push([highlightItemId, false]);
		if (addParentId) targets.push([addParentId, true]);
		if (targets.length === 0) return;
		untrack(() => {
			for (const [id, includeSelf] of targets) {
				for (const ancestor of collapsedAncestorIds(items, id, isCollapsed, includeSelf)) setCollapsed(ancestor, false);
			}
		});
	});

	// Folder rows share root order with items and are never hidden by a filter.
	const allRows = $derived(listRows(treeItems, viewFolders));
	const visibleRows = $derived.by(() => {
		const visible = new Set(shownTreeItems.map(({ item }) => item.id));
		return allRows.filter((row) => row.folder || visible.has(row.item.id));
	});
	let activeCursorIndex = $derived(activeCursorId ? shownTreeItems.findIndex(i => i.item.id === activeCursorId) : -1);
	let selectionMode = $state(false);
	let selectedIds = $state<Set<string>>(new Set());

	// Count of all checked items (excluding headings and notes)
	const checkedCount = $derived(items.filter((i) => !i.heading && !i.note && isDone(i)).length);
	const uncheckedCount = $derived(items.filter((i) => !i.heading && !i.note && !isDone(i)).length);
	// Count of items that "Del checked" would actually delete
	const delCheckedCount = $derived(
		selectedIds.size > 0
			? items.filter((i) => selectedIds.has(i.id) && isDone(i)).length
			: checkedCount
	);

	// ── Universal input (add + edit) ─────────────────────────────────────────
	// A single text input always at the top — iOS opens keyboard in the same
	// place every time, preventing the scroll-jump on focus.
	type InputMode = 'add' | 'edit';
	let inputMode = $state<InputMode>('add');
	let universalValue = $state('');
	// bind:this requires a plain let (not $state) to receive the real DOM node
	let universalInputEl = $state<HTMLTextAreaElement | null>(null);

	function resizeUniversal() {
		if (!universalInputEl) return;
		universalInputEl.style.height = 'auto';
		universalInputEl.style.height = universalInputEl.scrollHeight + 'px';
	}

	$effect(() => {
		void universalValue;
		tick().then(resizeUniversal);
	});
	// Subtask / subnote context when adding a child item
	let newItemParentId = $state<string | null>(null);
	let parentHereId = $state<string | null>(null);
	const addParentId = $derived(newItemParentId ?? parentHereId);
	const parentHereItem = $derived(items.find((item) => item.id === parentHereId) ?? null);
	// The add bar remembers todo, note or folder for the list's top level and for each folder inside it.
	const savedAddMode = $derived.by(() => { void docState.version; return listExists ? readAddMode(listId, viewFolderId) : 'todo'; });
	let newItemIsNote = $state(false);
	let newItemIsFolder = $state(false);
	const addingFolder = $derived(newItemIsFolder && addParentId === null);

	function resetAddMode() {
		newItemIsNote = savedAddMode === 'note';
		newItemIsFolder = savedAddMode === 'folder';
	}

	$effect(() => {
		if (newItemParentId === null) resetAddMode();
	});

	function focusInput() {
		tick().then(() => universalInputEl?.focus());
	}

	function setParentHere(item: Item) {
		if (!canEditList) return;
		if (inputMode === 'edit') cancelEdit();
		pricingItemId = null;
		qtyItemId = null;
		newItemParentId = null;
		resetAddMode();
		parentHereId = item.id;
		focusInput();
	}

	function cancelParentHere() {
		parentHereId = null;
		resetAddMode();
	}

	function toggleNoteTask(item: Item) {
		if (!canEditList) return;
		const current = readItems(listId).find((entry) => entry.id === item.id);
		if (!current || current.heading) return;
		if (pricingItemId === current.id) { pricingItemId = null; priceBuffer = ''; }
		if (qtyItemId === current.id) { qtyItemId = null; qtyBuffer = ''; }
		updateItem(current.id, { note: !current.note, ...(current.note ? { fullScreen: false } : {}), ...(current.cancelled ? { cancelled: false } : {}) });
	}

	function getInfoPinMenuItem(item: Item): MenuItem {
		return {
			label: 'ℹ️ Info & Pin',
			submenu: [
				{ label: 'ℹ️ Info', action: () => infoItem = item },
				{ label: item.pinned ? '📍 Unpin' : '📍 Pin', action: () => { if (canEditList) updateItem(item.id, { pinned: !item.pinned }); } },
				{ label: '📝 Note/Task', action: () => toggleNoteTask(item) },
				...(!item.note && !item.heading ? [{ label: item.cancelled ? '↩ Reopen' : '🚫 Cancel', action: () => { if (canEditList) setItemCancelled(item.id, !item.cancelled); } }] : [])
			]
		};
	}

	function addItem() {
		if (!canEditList || !universalValue.trim()) return;
		if (addingFolder) {
			try {
				createListFolder(listId, universalValue.trim(), viewFolderId, settings.addItemPosition);
			} catch (error) {
				alert(error instanceof Error ? error.message : String(error));
				return;
			}
			universalValue = '';
			focusInput();
			return;
		}
		const pos = newItemParentId !== null ? 'bottom'
			: parentHereId !== null ? settings.parentHerePosition : settings.addItemPosition;
		createItem(listId, universalValue.trim(), null, addParentId, newItemIsNote, pos, undefined, viewFolderId);
		universalValue = '';
		newItemParentId = null;
		resetAddMode();
		focusInput();
	}

	// ── Clipboard import ───────────────────────────────────────────────────
	function serializeClipboardItems(source: Item[]): string {
		return serializeClipboardEntries(source.map((item) => ({ kind: 'item', item, parentId: item.parentId })));
	}

	/** Folders carry their contents; a root item inside an exported folder names it as parent. */
	function serializeClipboardEntries(entries: ClipboardEntry[]): string {
		const exportData = {
			__list_app__: true,
			version: 2,
			items: entries.map((entry) => {
				if (entry.kind === 'folder') {
					const ex: ExportedItem = { id: entry.folder.id, name: entry.folder.name, folder: true };
					if (entry.parentId !== null) ex.parentId = entry.parentId;
					return ex;
				}
				const { item } = entry;
				const ex: ExportedItem = { id: item.id, name: item.name };
				if (item.price !== null) ex.price = item.price;
				if (item.qty !== null) ex.qty = item.qty;
				if (folderCheckboxes.length > 0) {
					const names = folderCheckboxes.filter((c) => isChecked(item, c.id)).map((c) => c.name);
					if (names.length > 0) ex.checkedNames = names;
				} else if (item.checked) {
					ex.checked = true;
				}
				if (item.cancelled) ex.cancelled = true;
				if (item.heading) ex.heading = true;
				if (item.note) ex.note = true;
				if (item.pinned) ex.pinned = true;
				if (item.fullScreen) ex.fullScreen = true;
				const richText = readItemRichText(getDoc(), item.id, item.name);
				if (richText !== undefined) ex.richText = richText;
				if (entry.parentId !== null) ex.parentId = entry.parentId;
				return ex;
			})
		};
		return JSON.stringify(exportData, null, 2);
	}

	async function writeClipboard(text: string, message: string) {
		try {
			await navigator.clipboard.writeText(text);
			copyMessage = message;
			copyStatus = 'copied';
			setTimeout(() => { copyStatus = 'idle'; }, 2000);
		} catch {
			copyMessage = '✗ Clipboard access denied.';
			copyStatus = 'error';
			setTimeout(() => { copyStatus = 'idle'; }, 3000);
		}
	}

	function viewClipboardJson(ids?: ReadonlySet<string>): string {
		return serializeClipboardEntries(clipboardEntries(listItems, listFolders, viewFolderId, ids));
	}

	async function exportToClipboard() {
		await writeClipboard(viewClipboardJson(selectedIds.size > 0 ? selectedIds : undefined), '✓ Copied as JSON!');
		showHeaderMenu = false;
	}

	function getCopyMenuItem(item: Item): MenuItem {
		return {
			label: '📋 Copy & Link',
			submenu: [
				{ label: '🔗 Tag as Link', action: () => copyRefToClipboard(item.id) },
				{ label: '📋 Copy', action: () => writeClipboard(item.name, '✓ Copied!') },
				{ label: '📋 Copy JSON', action: () => writeClipboard(serializeClipboardItems([item]), '✓ Copied as JSON!') },
				...getDokuWikiMenuItems(item)
			]
		};
	}

	function getDokuWikiMenuItems(item: Item): MenuItem[] {
		if (!item.dokuwiki) return [{
			label: '📝 DokuWiki', action: () => markForDokuWiki(item),
			side: { icon: '📄', title: 'Dokuwiki new page', action: () => markForDokuWiki(item, true) }
		}];
		const badge = dokuwikiBadges.get(item.id);
		const newPage = item.dokuwiki.newPage === true;
		return [
			...(badge?.href ? [{ label: '🌐 Open in DokuWiki', href: badge.href, action: () => window.open(badge.href!, '_blank', 'noopener') }] : []),
			{ label: newPage ? '📄 DokuWiki new page: on' : '📄 DokuWiki new page: off', action: () => { if (canEditList) setNewPage(item.id, !newPage); } },
			{ label: '🔁 DokuWiki: retry', action: () => { if (canEditList) retryItem(item.id); } },
			{ label: '🚫 DokuWiki: stop', action: () => { if (canEditList) stopItem(item.id); } }
		];
	}

	function markForDokuWiki(item: Item, newPage = false) {
		if (!canEditList) return;
		if (!isConfigured()) {
			alert('Set the DokuWiki URL first: Settings → DokuWiki settings.');
			return;
		}
		markItem(item.id, { newPage });
		void promptForTokenIfMissing();
	}

	function onDokuWikiBadge(item: Item, badge: ItemBadge) {
		if (badge.badge === 'auth') openTokenDialog(badge.title);
		else if (badge.badge === 'error') { if (canEditList && confirm(`${badge.title}\n\nTry again now?`)) retryItem(item.id); }
		else if (badge.href) window.open(badge.href, '_blank', 'noopener');
	}

	let isPasting = $state(false);
	let isActive = true;
	let listContextVersion = 0;

	async function importFromClipboard(mode: 'items' | 'tasks' = 'items') {
		if (isPasting || !canEditList) return;
		const targetListId = listId;
		const targetFolderId = viewFolderId;
		const contextVersion = listContextVersion;
		const addPosition = settings.addItemPosition;
		const isCurrent = () => isActive && listId === targetListId &&
			listContextVersion === contextVersion && !commitState.isHistorical;
		isPasting = true;
		try {
			let text: string;
			try {
				text = await navigator.clipboard.readText();
			} catch {
				if (isCurrent()) alert('Could not read clipboard. Make sure you have granted clipboard permission.');
				return;
			}

			// A completed clipboard read must never write into another list or document view.
			if (!isCurrent() || !readLists().some((list) => list.id === targetListId)) return;

			if (mode === 'tasks') {
				const todos = parseClipboardTodos(text);
				if (todos === null) {
					alert('No tasks found in clipboard. Use [ ], [X] or [C] followed by a space and task text.');
				} else if (todos.length > 0) {
					createItemsFromExport(targetListId, todos, { addPosition, skipExisting: true, listFolderId: targetFolderId });
				}
				return;
			}

			let parsed: unknown;
			const trimmed = text.trim();
			if (trimmed.startsWith('{')) {
				try {
					parsed = JSON.parse(trimmed);
				} catch {
					if (/"__list_app__"\s*:/.test(trimmed)) throw new Error('The clipboard export is incomplete or invalid JSON.');
				}
			}

			if (typeof parsed === 'object' && parsed !== null && '__list_app__' in parsed) {
				if (parsed.__list_app__ !== true) throw new Error('Invalid clipboard export.');
				if ('version' in parsed && parsed.version !== 1 && parsed.version !== 2) throw new Error('This clipboard export requires a newer app.');
				if (!('items' in parsed) || !Array.isArray(parsed.items) || parsed.items.length === 0) {
					alert('No valid items found in clipboard export.');
					return;
				}
				createItemsFromExport(targetListId, parsed.items as ExportedItem[], { addPosition, listFolderId: targetFolderId });
			} else {
				if (typeof parsed === 'object' && parsed !== null && 'version' in parsed && 'folders' in parsed && 'lists' in parsed && 'items' in parsed) throw new Error('Restore backup files through Settings → Backup & Restore.');
				// Plain text: one item per line, excluding blank lines and lines without letters.
				const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => /\p{L}/u.test(line));
				if (lines.length === 0) {
					alert('No valid items found in clipboard.');
					return;
				}
				// Compare with the list before importing, retaining duplicates within the paste.
				const existingNames = new Set(readItems(targetListId, targetFolderId).map((item) => importNameKey(item.name)));
				const newLines = lines.filter((line) => !existingNames.has(importNameKey(line)));
				if (newLines.length > 0) createItemsBatch(targetListId, newLines, addPosition, targetFolderId);
			}
		} catch (error) {
			if (isCurrent()) alert(`Import failed: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			isPasting = false;
		}
	}

	// ── Edit item name via universal input ────────────────────────────────────────
	let editingId = $state<string | null>(null);

	// Which item's price is currently being edited via the keypad
	let pricingItemId = $state<string | null>(null);
	let priceBuffer = $state('');

	// Which item's quantity is currently being edited via the keypad
	let qtyItemId = $state<string | null>(null);
	let qtyBuffer = $state('');

	function startEditName(item: Item) {
		if (!canEditList) return;
		editingId = item.id;
		inputMode = 'edit';
		universalValue = item.name;
		pricingItemId = null;
		qtyItemId = null;
		newItemParentId = null;
		resetAddMode();
		focusInput();
	}

	function startEditFolderName(folder: ListFolder) {
		if (!canEditList) return;
		editingId = folder.id;
		inputMode = 'edit';
		universalValue = folder.name;
		pricingItemId = null;
		qtyItemId = null;
		newItemParentId = null;
		focusInput();
	}

	function submitEditName() {
		if (!canEditList || !editingId) return;
		const trimmed = universalValue.trim();
		if (trimmed && listFoldersById.has(editingId)) updateListFolder(editingId, { name: trimmed });
		else if (trimmed) updateItem(editingId, { name: trimmed });
		universalInputEl?.blur();
		cancelEdit();
	}

	function cancelEdit() {
		editingId = null;
		inputMode = 'add';
		universalValue = '';
		newItemParentId = null;
		resetAddMode();
		universalInputEl?.blur();
	}

	function startEditPrice(item: Item) {
		if (!canEditList) return;
		cancelLongPress(); // prevent long-press selection firing after price editor opens
		pricingItemId = item.id;
		qtyItemId = null;
		// Use toFixed to avoid float stringification artefacts (e.g. 1.1000000000000001)
		priceBuffer = item.price !== null
			? (item.price < 0 ? '-' : '') + Math.abs(item.price).toFixed(2).replace(/\.?0+$/, '')
			: '';
		cancelEdit();
	}

	function startEditQty(item: Item) {
		if (!canEditList) return;
		cancelLongPress();
		qtyItemId = item.id;
		pricingItemId = null;
		qtyBuffer = item.qty !== null ? String(item.qty) : '';
		cancelEdit();
	}

	function handleKeypadInput(key: string) {
		if (!canEditList) return;
		if (qtyItemId) {
			// Quantity mode — integers only, no decimal, no negative
			if (key === 'enter') {
				commitQty();
			} else if (key === 'backspace') {
				qtyBuffer = qtyBuffer.slice(0, -1);
			} else if (key === 'minus' || key === '.') {
				// Not allowed for qty
			} else {
				if (qtyBuffer.length >= 4) return; // max 4 digits
				qtyBuffer += key;
			}
			return;
		}
		if (!pricingItemId) return;
		if (key === 'enter') {
			commitPrice();
		} else if (key === 'backspace') {
			priceBuffer = priceBuffer.slice(0, -1);
		} else if (key === 'minus') {
			// Toggle sign — just prepend/strip the '-' character to preserve what was typed
			if (!priceBuffer || priceBuffer === '-') return;
			priceBuffer = priceBuffer.startsWith('-') ? priceBuffer.slice(1) : '-' + priceBuffer;
		} else if (key === '.') {
			if (!priceBuffer.includes('.')) priceBuffer += '.';
		} else {
			// Limit to 2 decimal places
			const parts = priceBuffer.split('.');
			if (parts[1] !== undefined && parts[1].length >= 2) return;
			priceBuffer += key;
		}
	}

	function commitPrice() {
		if (!canEditList || !pricingItemId) return;
		const val = parseFloat(priceBuffer);
		updateItem(pricingItemId, { price: isNaN(val) ? null : Math.round(val * 100) / 100 });
		pricingItemId = null;
		priceBuffer = '';
	}

	function commitQty() {
		if (!canEditList || !qtyItemId) return;
		const val = parseInt(qtyBuffer, 10);
		updateItem(qtyItemId, { qty: isNaN(val) || val <= 0 ? null : val });
		qtyItemId = null;
		qtyBuffer = '';
	}

	// ── Physical keyboard input for the numeric keypad ────────────────────────────
	// When the price/qty keypad is open, route physical keyboard events through
	// handleKeypadInput so laptop/desktop/iPad-with-keyboard users can type normally.
	// The SIP (software keyboard) is intentionally NOT triggered — no text input is
	// focused while the custom keypad is open.
	$effect(() => {
		if (!pricingItemId && !qtyItemId) return;
		function onKeyDown(e: KeyboardEvent) {
			// Don't intercept if focus is inside a text input (e.g. the universal bar somehow active)
			if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
			let key: string | null = null;
			if (e.key >= '0' && e.key <= '9') key = e.key;
			else if (e.key === 'Backspace') key = 'backspace';
			else if (e.key === 'Enter') key = 'enter';
			else if (e.key === '.' || e.key === ',') key = '.';
			else if (e.key === '-') key = 'minus';
			else if (e.key === 'Escape') {
				// Escape = cancel (discard), Enter = commit (save)
				e.preventDefault();
				if (pricingItemId) { pricingItemId = null; priceBuffer = ''; }
				else { qtyItemId = null; qtyBuffer = ''; }
			}
			if (key !== null) {
				e.preventDefault();
				handleKeypadInput(key);
			}
		}
		document.addEventListener('keydown', onKeyDown);
		return () => document.removeEventListener('keydown', onKeyDown);
	});

	// Cache Intl formatters — creating them on every call is expensive
	const _numFmt = new Intl.NumberFormat(undefined, {
		style: 'decimal', minimumFractionDigits: 2, maximumFractionDigits: 2
	});
	// Detect whether currency symbol goes before the number.
	// Test with USD: format as currency and check if first char is non-digit/non-space.
	const _symbolBefore = (() => {
		const s = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(1);
		return /^[^\d\s]/.test(s); // true if starts with a symbol character
	})();

	function formatPrice(price: number | null): string {
		if (price === null) return '—';
		const symbol = settings.currency;
		const formatted = _numFmt.format(Math.abs(price));
		const sign = price < 0 ? '-' : '';
		return _symbolBefore ? `${sign}${symbol}${formatted}` : `${sign}${formatted}${symbol}`;
	}

	// ── Check-off ────────────────────────────────────────────────────────────────
	function toggleCheck(item: Item) {
		if (!canEditList) return;
		updateItem(item.id, { checked: !item.checked });
	}

	// ── Bulk actions ─────────────────────────────────────────────────────────────
	// Move items

	// ── Selection mode ────────────────────────────────────────────────────────────
	let showSelectionPanel = $state(false);
	let destinationMarks = $state(readDestinationMarks());
	let selectedMoveMark = $state('');
	let markMoveError = $state('');
	const folderMoveTarget = $derived(getFolderMoveTarget(allLists, allFolders));
	const folderMoveLabel = $derived(folderMoveTarget?.id === listId
		? `Already in the ${settings.addListPosition} list in this folder`
		: folderMoveTarget
			? `Move selected items and subtrees to ${settings.addListPosition} list: ${folderMoveTarget.name}`
			: 'No available destination list in this folder');

	function getFolderMoveTarget(lists: ListMeta[], folders: Folder[]): ListMeta | null {
		const source = lists.find((list) => list.id === listId);
		if (!source) return null;
		const destinations = lists
			.filter((list) => list.folderId === source.folderId && list.type !== 'divider' && !isListEffectivelyArchived(list, folders))
			.sort((a, b) => a.order - b.order);
		return (settings.addListPosition === 'top' ? destinations[0] : destinations.at(-1)) ?? null;
	}

	function moveSelectedToFolderEdge() {
		if (!canEditList || selectedIds.size === 0) return;
		const destination = getFolderMoveTarget(readLists(), readFolders());
		if (!destination || destination.id === listId) return;
		if (moveItemsToDestination(listId, [...selectedIds], { listId: destination.id, parentId: null }, settings.addItemPosition)) {
			exitSelectionMode();
		} else {
			alert('Cannot move these items here. The destination or selection may have changed.');
		}
	}

	// ── Quick list rollover ───────────────────────────────────────────────────────
	let showRolloverModal = $state(false);
	let showRolloverItemSelectModal = $state(false);
	let rolloverScope = $state<'incomplete' | 'selected' | 'all'>('incomplete');
	let rolloverSelectedIds = $state<Set<string>>(new Set());
	let rolloverSelectedBackup = $state<Set<string>>(new Set());
	let lastClickedScope = $state<'incomplete' | 'all' | null>(null);
	let rolloverOffset = $state(1);
	let rolloverCustomDate = $state('');
	let showRolloverCustomPicker = $state(false);
	let rolloverTargetName = $state('');
	let rolloverToast = $state<{ message: string; listId: string } | null>(null);
	let rolloverToastTimer: ReturnType<typeof setTimeout> | null = null;

	const DAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	const DAY_NAMES_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

	function pad2(n: number): string {
		return String(n).padStart(2, '0');
	}

	interface ParsedListNameDate {
		date: Date;
		format: 'iso' | 'dmy' | 'dm';
		hasDayName: 'short' | 'long' | false;
		dayNameMatched?: string;
		separator: string;
		yearDigits: number;
		prefix: string;
		suffix: string;
	}

	function parseDateFromListName(name: string): ParsedListNameDate | null {
		// 1. ISO: (DayName)? YYYY-MM-DD
		const isoRegex = /(?:(\b(?:Sun(?:day)?|Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?)[,\s]*))?(\d{4})([-/.])(\d{1,2})\3(\d{1,2})\b/i;
		const isoMatch = name.match(isoRegex);
		if (isoMatch && isoMatch.index !== undefined) {
			const dayPart = isoMatch[1];
			const year = parseInt(isoMatch[2], 10);
			const month = parseInt(isoMatch[4], 10) - 1;
			const day = parseInt(isoMatch[5], 10);
			const d = new Date(year, month, day);
			if (!isNaN(d.getTime())) {
				return {
					date: d,
					format: 'iso',
					hasDayName: dayPart ? (dayPart.trim().length <= 3 ? 'short' : 'long') : false,
					dayNameMatched: dayPart ? dayPart.trim() : undefined,
					separator: isoMatch[3],
					yearDigits: 4,
					prefix: name.slice(0, isoMatch.index),
					suffix: name.slice(isoMatch.index + isoMatch[0].length)
				};
			}
		}

		// 2. DMY: (DayName)? DD/MM/YYYY or DD/MM/YY
		const dmyRegex = /(?:(\b(?:Sun(?:day)?|Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?)[,\s]*))?(\d{1,2})([-/.])(\d{1,2})\3(\d{2,4})\b/i;
		const dmyMatch = name.match(dmyRegex);
		if (dmyMatch && dmyMatch.index !== undefined) {
			const dayPart = dmyMatch[1];
			const day = parseInt(dmyMatch[2], 10);
			const month = parseInt(dmyMatch[4], 10) - 1;
			let year = parseInt(dmyMatch[5], 10);
			const yearDigits = dmyMatch[5].length;
			if (year < 100) year += 2000;
			const d = new Date(year, month, day);
			if (!isNaN(d.getTime())) {
				return {
					date: d,
					format: 'dmy',
					hasDayName: dayPart ? (dayPart.trim().length <= 3 ? 'short' : 'long') : false,
					dayNameMatched: dayPart ? dayPart.trim() : undefined,
					separator: dmyMatch[3],
					yearDigits,
					prefix: name.slice(0, dmyMatch.index),
					suffix: name.slice(dmyMatch.index + dmyMatch[0].length)
				};
			}
		}

		// 3. DM without year: (DayName)? DD/MM
		const dmRegex = /(?:(\b(?:Sun(?:day)?|Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?)[,\s]*))?(\d{1,2})([-/.])(\d{1,2})\b/i;
		const dmMatch = name.match(dmRegex);
		if (dmMatch && dmMatch.index !== undefined) {
			const dayPart = dmMatch[1];
			const day = parseInt(dmMatch[2], 10);
			const month = parseInt(dmMatch[4], 10) - 1;
			const year = new Date().getFullYear();
			const d = new Date(year, month, day);
			if (!isNaN(d.getTime())) {
				return {
					date: d,
					format: 'dm',
					hasDayName: dayPart ? (dayPart.trim().length <= 3 ? 'short' : 'long') : false,
					dayNameMatched: dayPart ? dayPart.trim() : undefined,
					separator: dmMatch[3],
					yearDigits: 0,
					prefix: name.slice(0, dmMatch.index),
					suffix: name.slice(dmMatch.index + dmMatch[0].length)
				};
			}
		}

		return null;
	}

	function computeRolloverDate(currentListName: string, offsetDays: number, explicitDate?: Date): { targetName: string; targetDate: Date } {
		const parsed = parseDateFromListName(currentListName);
		let baseDate: Date;
		if (explicitDate) {
			baseDate = explicitDate;
		} else if (parsed) {
			baseDate = new Date(parsed.date.getFullYear(), parsed.date.getMonth(), parsed.date.getDate() + offsetDays);
		} else {
			const now = new Date();
			baseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
		}

		if (parsed) {
			let dayPart = '';
			if (parsed.hasDayName) {
				const dayName = parsed.hasDayName === 'short'
					? DAY_NAMES_SHORT[baseDate.getDay()]
					: DAY_NAMES_LONG[baseDate.getDay()];
				const trailingSpace = parsed.dayNameMatched && parsed.dayNameMatched.includes(',') ? ', ' : ' ';
				dayPart = `${dayName}${trailingSpace}`;
			}

			let datePart = '';
			const sep = parsed.separator;
			if (parsed.format === 'iso') {
				datePart = `${baseDate.getFullYear()}${sep}${pad2(baseDate.getMonth() + 1)}${sep}${pad2(baseDate.getDate())}`;
			} else if (parsed.format === 'dmy') {
				const yStr = parsed.yearDigits === 2 ? String(baseDate.getFullYear()).slice(-2) : String(baseDate.getFullYear());
				datePart = `${pad2(baseDate.getDate())}${sep}${pad2(baseDate.getMonth() + 1)}${sep}${yStr}`;
			} else {
				datePart = `${pad2(baseDate.getDate())}${sep}${pad2(baseDate.getMonth() + 1)}`;
			}

			return {
				targetName: `${parsed.prefix}${dayPart}${datePart}${parsed.suffix}`,
				targetDate: baseDate
			};
		}

		// Sibling list check in current folder
		const currentList = allLists.find((l) => l.id === listId);
		if (currentList && currentList.folderId) {
			const sibling = allLists.find((l) => l.folderId === currentList.folderId && l.id !== listId && parseDateFromListName(l.name));
			if (sibling) {
				const sibParsed = parseDateFromListName(sibling.name)!;
				const dayName = sibParsed.hasDayName === 'long'
					? DAY_NAMES_LONG[baseDate.getDay()]
					: DAY_NAMES_SHORT[baseDate.getDay()];
				const yStr = sibParsed.yearDigits === 2 ? String(baseDate.getFullYear()).slice(-2) : String(baseDate.getFullYear());
				const sep = sibParsed.separator;
				const dateStr = sibParsed.format === 'iso'
					? `${baseDate.getFullYear()}${sep}${pad2(baseDate.getMonth() + 1)}${sep}${pad2(baseDate.getDate())}`
					: `${pad2(baseDate.getDate())}${sep}${pad2(baseDate.getMonth() + 1)}${sep}${yStr}`;
				const formatted = sibParsed.hasDayName ? `${dayName} ${dateStr}` : dateStr;
				return {
					targetName: formatted,
					targetDate: baseDate
				};
			}
		}

		// Default fallback: "DD/MM/YY"
		const defaultFormatted = `${pad2(baseDate.getDate())}/${pad2(baseDate.getMonth() + 1)}/${String(baseDate.getFullYear()).slice(-2)}`;
		return {
			targetName: defaultFormatted,
			targetDate: baseDate
		};
	}

	const rolloverDestinationList = $derived.by(() => {
		const trimmed = rolloverTargetName.trim().toLowerCase();
		if (!trimmed) return null;
		const current = allLists.find((l) => l.id === listId);
		const folderId = current?.folderId ?? null;
		return allLists.find(
			(l) => l.folderId === folderId && l.type !== 'divider' && !isListEffectivelyArchived(l, allFolders) && l.name.trim().toLowerCase() === trimmed
		) ?? null;
	});

	function isFolderDefaultItem(item: Item): boolean {
		if (!folderDefaultItems || folderDefaultItems.length === 0) return false;
		const trimmedName = item.name.trim().toLowerCase();
		return folderDefaultItems.some(
			(di) => di.name.trim().toLowerCase() === trimmedName && Boolean(di.note) === Boolean(item.note)
		);
	}

	function isItemIncompleteForRollover(item: Item): boolean {
		return !isDone(item) && !item.heading && !item.note && !isFolderDefaultItem(item);
	}

	// Rollover covers the open view and the folders below it.
	const incompleteItemCount = $derived(
		viewSubtreeItems.filter(isItemIncompleteForRollover).length
	);

	const itemsToRolloverCount = $derived.by(() => {
		if (rolloverScope === 'selected') return rolloverSelectedIds.size;
		if (rolloverScope === 'all') return viewSubtreeItems.length;
		return incompleteItemCount;
	});

	function autoSelectInput(el: HTMLElement) {
		tick().then(() => {
			el.focus();
			if (el instanceof HTMLInputElement) el.select();
		});
	}

	function openRolloverModal(preferredScope?: 'incomplete' | 'selected' | 'all') {
		if (!canEditList || commitState.isHistorical) return;
		lastClickedScope = null;
		const incompleteIds = items.filter(isItemIncompleteForRollover).map((i) => i.id);
		if (preferredScope === 'selected' && selectedIds.size > 0) {
			rolloverScope = 'selected';
			rolloverSelectedIds = new Set(selectedIds);
		} else if (preferredScope === 'all') {
			rolloverScope = 'all';
			rolloverSelectedIds = new Set(items.map((i) => i.id));
		} else if (preferredScope === 'incomplete') {
			rolloverScope = 'incomplete';
			rolloverSelectedIds = new Set(incompleteIds);
		} else if (selectionMode && selectedIds.size > 0) {
			rolloverScope = 'selected';
			rolloverSelectedIds = new Set(selectedIds);
		} else if (incompleteItemCount > 0) {
			rolloverScope = 'incomplete';
			rolloverSelectedIds = new Set(incompleteIds);
		} else {
			rolloverScope = 'all';
			rolloverSelectedIds = new Set(items.map((i) => i.id));
		}
		rolloverOffset = 1;
		rolloverCustomDate = '';
		showRolloverCustomPicker = false;
		showRolloverItemSelectModal = false;
		const res = computeRolloverDate(listMeta?.name ?? '', 1);
		rolloverTargetName = res.targetName;
		showRolloverModal = true;
	}

	function selectRolloverOffset(offset: number) {
		rolloverOffset = offset;
		showRolloverCustomPicker = false;
		rolloverCustomDate = '';
		const res = computeRolloverDate(listMeta?.name ?? '', offset);
		rolloverTargetName = res.targetName;
	}

	function onRolloverCustomDateChange() {
		if (!rolloverCustomDate) return;
		const [y, m, d] = rolloverCustomDate.split('-').map(Number);
		if (!y || !m || !d) return;
		const explicit = new Date(y, m - 1, d);
		const res = computeRolloverDate(listMeta?.name ?? '', 0, explicit);
		rolloverTargetName = res.targetName;
	}

	function selectRolloverIncompleteScope() {
		rolloverScope = 'incomplete';
		lastClickedScope = 'incomplete';
		rolloverSelectedIds = new Set(items.filter(isItemIncompleteForRollover).map((i) => i.id));
	}

	function selectRolloverAllScope() {
		rolloverScope = 'all';
		lastClickedScope = 'all';
		rolloverSelectedIds = new Set(items.map((i) => i.id));
	}

	function selectRolloverCustomScope() {
		if (lastClickedScope === 'all') {
			rolloverSelectedIds = new Set(items.map((i) => i.id));
		} else if (lastClickedScope === 'incomplete') {
			rolloverSelectedIds = new Set(items.filter(isItemIncompleteForRollover).map((i) => i.id));
		} else if (rolloverSelectedIds.size === 0) {
			rolloverSelectedIds = new Set(items.filter(isItemIncompleteForRollover).map((i) => i.id));
		}
		rolloverSelectedBackup = new Set(rolloverSelectedIds);
		showRolloverItemSelectModal = true;
	}

	function deselectAllRolloverItems() {
		rolloverSelectedIds = new Set();
	}

	function selectIncompleteRolloverItems() {
		rolloverSelectedIds = new Set(items.filter(isItemIncompleteForRollover).map((i) => i.id));
	}

	function selectAllRolloverItems() {
		rolloverSelectedIds = new Set(items.map((i) => i.id));
	}

	function toggleRolloverItem(id: string) {
		const next = new Set(rolloverSelectedIds);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		rolloverSelectedIds = next;
	}

	function confirmRolloverItemSelection() {
		rolloverScope = 'selected';
		lastClickedScope = null;
		showRolloverItemSelectModal = false;
	}

	function cancelRolloverItemSelection() {
		rolloverSelectedIds = new Set(rolloverSelectedBackup);
		showRolloverItemSelectModal = false;
	}

	function toggleSelectIncomplete() {
		if (!canEditList) return;
		const incompleteIds = items.filter((i) => !i.heading && !i.note && !isDone(i)).map((i) => i.id);
		const allSelected = incompleteIds.length > 0 && incompleteIds.every((id) => selectedIds.has(id));
		const next = new Set(selectedIds);
		if (allSelected) {
			for (const id of incompleteIds) next.delete(id);
		} else {
			for (const id of incompleteIds) next.add(id);
		}
		selectedIds = next;
	}

	function getRolloverItemIds(): string[] {
		if (rolloverScope === 'selected') {
			return [...rolloverSelectedIds];
		}
		if (rolloverScope === 'all') {
			// Folders move whole, including empty ones.
			return [...items.map((i) => i.id), ...viewFolders.map((folder) => folder.id)];
		}
		return viewSubtreeItems.filter(isItemIncompleteForRollover).map((i) => i.id);
	}

	function submitRollover() {
		if (!canEditList || commitState.isHistorical || !rolloverTargetName.trim()) return;
		const current = allLists.find((l) => l.id === listId);
		if (!current) return;

		const targetIds = getRolloverItemIds();
		if (targetIds.length === 0) {
			alert('No items to move.');
			return;
		}

		let targetList = rolloverDestinationList;
		if (!targetList) {
			const isFuture = rolloverOffset > 0;
			const newId = createList(
				rolloverTargetName.trim(),
				current.folderId,
				current.type,
				current.color,
				settings.addListPosition,
				isFuture
			);
			targetList = readLists().find((l) => l.id === newId) ?? null;
		}

		if (!targetList || targetList.id === listId) {
			alert('Could not determine a valid destination list.');
			return;
		}

		const movedCount = rolloverScope === 'all' ? viewSubtreeItems.length
			: targetIds.filter((id) => !listFoldersById.has(id)).length;
		const success = rolloverScope === 'incomplete'
			? moveItemsKeepingFolders(listId, targetIds, targetList.id, viewFolderId, settings.addItemPosition)
			: moveItemsToDestination(listId, targetIds, { listId: targetList.id, parentId: null }, settings.addItemPosition);
		if (!success) {
			alert('Cannot move items to the destination list.');
			return;
		}

		showRolloverModal = false;
		if (selectionMode) {
			exitSelectionMode();
		}

		const targetName = targetList.name;
		const destId = targetList.id;
		rolloverToast = {
			message: `Moved ${movedCount} item${movedCount === 1 ? '' : 's'} to "${targetName}"`,
			listId: destId
		};
		if (rolloverToastTimer) clearTimeout(rolloverToastTimer);
		rolloverToastTimer = setTimeout(() => {
			rolloverToast = null;
			rolloverToastTimer = null;
		}, 6000);
	}

	function canMoveSelection(destination: ItemMoveDestination): boolean {
		if (!canEditList || selectedIds.size === 0) return false;
		const sameList = destination.listId === listId;
		return planListEntryMove(
			listItems,
			sameList ? listItems : allItemsAll.filter((item) => item.listId === destination.listId),
			listFolders,
			sameList ? listFolders : allListFolders.filter((folder) => folder.listId === destination.listId),
			selectedIds,
			destination
		) !== null;
	}

	const compatibleMoveMarks = $derived.by(() => {
		const lists = allLists.filter((list) => list.type !== 'divider' && !isListEffectivelyArchived(list, allFolders));
		const foldersById = new Map(allListFolders.map((folder) => [folder.id, folder]));
		return Object.entries(destinationMarks).flatMap(([name, mark]) => {
			const destination = resolveMarkedItemDestination(mark, lists, allItemsAll, allListFolders);
			if (!destination || !canMoveSelection(destination)) return [];
			const listName = lists.find((list) => list.id === destination.listId)?.name;
			const targetName = destination.parentId
				? allItemsAll.find((item) => item.id === destination.parentId)?.name
				: destination.listFolderId
					? `${listName ?? '…'} › ${listFolderPathLabel(foldersById, destination.listFolderId)}`
					: listName;
			return [{ name, label: `${name} — ${targetName ?? '…'}` }];
		}).sort((a, b) =>
			Number(b.name === DEFAULT_MARK_NAME) - Number(a.name === DEFAULT_MARK_NAME) || a.name.localeCompare(b.name)
		);
	});

	function refreshDestinationMarks() {
		destinationMarks = readDestinationMarks();
	}

	$effect(() => {
		if (selectionMode && showSelectionPanel) refreshDestinationMarks();
	});

	$effect(() => {
		if (!selectionMode || !showSelectionPanel) return;
		if (!compatibleMoveMarks.some((mark) => mark.name === selectedMoveMark)) {
			selectedMoveMark = compatibleMoveMarks[0]?.name ?? '';
		}
	});

	function moveSelectedToMark() {
		if (!canEditList || selectedIds.size === 0 || !selectedMoveMark) return;
		const mark = getDestinationMark(selectedMoveMark);
		const folders = readFolders();
		const lists = readLists().filter((list) => list.type !== 'divider' && !isListEffectivelyArchived(list, folders));
		const destination = mark ? resolveMarkedItemDestination(mark, lists, readAllItems(), readListFolders()) : null;
		if (!destination || !moveItemsToDestination(listId, [...selectedIds], destination, settings.addItemPosition)) {
			markMoveError = 'This mark is no longer compatible with the selection. Choose another destination.';
			refreshDestinationMarks();
			return;
		}
		exitSelectionMode();
	}

	// ── Folder destinations inside this list ─────────────────────────────────────
	let folderMoveDestination = $state<string | null | undefined>(undefined);
	const ROOT_DESTINATION = '__list_root__';
	const folderMoveOptions = $derived.by(() => {
		const moving = listFolderDescendants(listFolders, selectedIds);
		const rootLabel = `${listMeta?.name ?? 'List'} (list root)`;
		return [
			{ id: ROOT_DESTINATION, label: rootLabel, disabled: !canMoveSelection({ listId, parentId: null, listFolderId: null }) },
			...listFolders
				.map((folder) => ({ id: folder.id, label: listFolderPathLabel(listFoldersById, folder.id), disabled: moving.has(folder.id) || !canMoveSelection({ listId, parentId: null, listFolderId: folder.id }) }))
				.sort((a, b) => a.label.localeCompare(b.label))
		];
	});

	function moveSelectedToListFolder() {
		if (!canEditList || selectedIds.size === 0 || folderMoveDestination == null) return;
		const folderId = folderMoveDestination === ROOT_DESTINATION ? null : folderMoveDestination;
		if (moveItemsToDestination(listId, [...selectedIds], { listId, parentId: null, listFolderId: folderId }, settings.addItemPosition)) {
			folderMoveDestination = undefined;
			exitSelectionMode();
		} else {
			alert('Cannot move these items here. A folder cannot move into itself, and the destination may have changed.');
		}
	}

	function markListFolder(folder: ListFolder, named = false) {
		if (!canEditList) return;
		const name = named ? prompt('Name for this mark', DEFAULT_MARK_NAME) : DEFAULT_MARK_NAME;
		if (name === null || !name.trim()) return;
		try {
			setDestinationMark(name, { kind: 'list-folder', id: folder.id });
			refreshDestinationMarks();
			copyMessage = `✓ Marked "${tName(folder.name)}" as "${name.trim()}".`;
			copyStatus = 'copied';
			setTimeout(() => { copyStatus = 'idle'; }, 2500);
		} catch {
			alert('Could not save the mark on this device. Please try again.');
		}
	}

	function folderHasContents(folder: ListFolder): boolean {
		const folderIds = listFolderDescendants(listFolders, [folder.id]);
		return folderIds.size > 1 || listItems.some((item) => item.listFolderId != null && folderIds.has(item.listFolderId));
	}

	function deleteListFolder(folder: ListFolder) {
		if (!canEditList) return;
		if (folderHasContents(folder)) {
			askDelete(`Delete folder "${tName(folder.name)}" and everything in it?`, () => deleteListEntries(listId, [folder.id]));
		} else {
			deleteListEntries(listId, [folder.id]);
		}
	}

	function getMoveSelectedIntoFolderItem(folder: ListFolder): MenuItem[] {
		if (canEditList && selectionMode && selectedIds.size > 0 && !selectedIds.has(folder.id) && canMoveSelection({ listId, parentId: null, listFolderId: folder.id })) {
			return [{ label: '↳ Move selected here', action: () => moveSelectionTo({ listId, parentId: null, listFolderId: folder.id }) }];
		}
		return [];
	}

	function moveSelectionTo(destination: ItemMoveDestination) {
		if (!canEditList || selectedIds.size === 0) return;
		if (moveItemsToDestination(listId, [...selectedIds], destination, settings.addItemPosition)) exitSelectionMode();
		else alert('Cannot move these items here. The destination may have changed, or the move would create an invalid hierarchy.');
	}

	function enterSelectionMode() {
		if (!canEditList) return;
		selectedIds = new Set();
		selectionMode = true;
		showSelectionPanel = false;
		selectedMoveMark = '';
		markMoveError = '';
		folderMoveDestination = undefined;
		showHeaderMenu = false;
		// Cancel any in-progress editing states
		cancelEdit();
		pricingItemId = null; priceBuffer = '';
		qtyItemId = null; qtyBuffer = '';
	}

	function exitSelectionMode() {
		selectionMode = false;
		showSelectionPanel = false;
		selectedIds = new Set();
		selectedMoveMark = '';
		markMoveError = '';
	}

	function toggleSelectionItem(id: string) {
		if (!canEditList) return;
		const next = new Set(selectedIds);
		if (next.has(id)) next.delete(id); else next.add(id);
		selectedIds = next;
		markMoveError = '';
	}

	const selectedItems = $derived(
		treeItems.filter(({ item }) => selectedIds.has(item.id)).map(({ item }) => item)
	);
	const selectedFolders = $derived(viewFolders.filter((folder) => selectedIds.has(folder.id)));
	const selectedRows = $derived(allRows.filter((row) => selectedIds.has(row.item.id)));

	async function copySelectedAsText() {
		const lines = selectedRows
			.map((row) => '  '.repeat(row.level) + (row.folder ? '📁 ' : '') + row.item.name.replace(/\r\n|\r|\n/g, ' '));
		if (lines.length === 0) return;
		await writeClipboard(lines.join('\n'), '✓ Copied selected items!');
	}

	function deleteSelected() {
		if (!canEditList) return;
		const ids = [...selectedIds];
		if (selectedFolders.length > 0) deleteListEntries(listId, ids);
		else deleteItemsBatch(ids);
		exitSelectionMode();
	}

	function reparentSelectedTo(targetId: string | null) {
		if (!canEditList || selectedIds.size === 0) return;
		if (reparentItems(listId, [...selectedIds], targetId, settings.addItemPosition, viewFolderId)) {
			exitSelectionMode();
		} else {
			alert('Cannot move these items here. The destination may have changed, or the move would create an invalid hierarchy.');
		}
	}

	function getReparentMenuItem(targetId: string) {
		if (canEditList && selectionMode && selectedIds.size > 0 && canMoveSelection({ listId, parentId: targetId })) {
			return [{ label: '↳ Reparent selected here', action: () => reparentSelectedTo(targetId) }];
		}
		return [];
	}


	function cycleFilter() {
		if (!canEditList) return;
		const next: FilterView = filterView === 'all' ? 'unchecked' : filterView === 'unchecked' ? 'checked' : 'all';
		if (viewFolder) updateListFolder(viewFolder.id, { filterView: next });
		else updateList(listId, { filterView: next });
	}

	function bulkUncheck() {
		if (!canEditList) return;
		const ids = selectedIds.size > 0
			? [...selectedIds].filter((id) => { const it = items.find((i) => i.id === id); return it && !it.heading && !it.note; })
			: items.filter((i) => !i.heading && !i.note).map((i) => i.id);
		if (ids.length === 0) return;
		const checkboxIds = folderCheckboxes.map((c) => c.id);
		askDelete(selectedIds.size > 0 ? 'Uncheck all selected items?' : 'Uncheck all items in this list?', () => {
			if (checkboxIds.length > 0) clearItemCheckboxes(ids, checkboxIds);
			else setItemsChecked(ids, false);
			selectedIds = new Set();
		}, selectedIds.size > 0 ? 'Uncheck selected' : 'Uncheck all');
	}

	function bulkDeleteChecked() {
		if (!canEditList) return;
		const targets =
			selectedIds.size > 0
				? items.filter((i) => selectedIds.has(i.id) && isDone(i)).map((i) => i.id)
				: items.filter((i) => isDone(i)).map((i) => i.id);
		deleteItemsBatch(targets);
		selectedIds = new Set();
	}

	// ── Long-press to select items ────────────────────────────────────────────────
	// `onlongpress` is not a real DOM event — implement via pointer events + timer.
	let longPressTimer: ReturnType<typeof setTimeout> | null = null;

	function onPointerDown(e: PointerEvent, id: string) {
		if (!canEditList) return;
		// Only fire on primary button / single touch
		if (e.button !== 0 && e.pointerType !== 'touch') return;
		cancelLongPress();
		const sourceListId = listId;
		const contextVersion = listContextVersion;
		longPressTimer = setTimeout(() => {
			longPressTimer = null;
			if (!canEditList || sourceListId !== listId || contextVersion !== listContextVersion || !(items.some((item) => item.id === id) || viewFolders.some((folder) => folder.id === id))) return;
			if (!selectionMode) enterSelectionMode();
			toggleSelectionItem(id);
		}, 500);
	}

	function cancelLongPress() {
		if (longPressTimer !== null) { clearTimeout(longPressTimer); longPressTimer = null; }
	}

	onDestroy(() => {
		isActive = false;
		listContextVersion++;
		cancelLongPress();
		if (rolloverToastTimer) clearTimeout(rolloverToastTimer);
	});

	// ── Drag reorder (pointer events — works on both touch and mouse) ──────────────
	let touchDragFrom = $state<number | null>(null);
	let touchDragOver = $state<number | null>(null);
	let touchDragParentKey = $state<string | null>(null); // item.parentId ?? '__top__'
	const dragBelowId = $derived(getDragBelowId());

	function getDragBelowId(): string | null {
		if (touchDragFrom === null || touchDragOver === null || touchDragParentKey === null || touchDragFrom >= touchDragOver) return null;
		const rowParentKey = (row: (typeof allRows)[number]) => row.folder ? '__top__' : (row.item.parentId ?? '__top__');
		const targetIndex = allRows.findIndex((row) => rowParentKey(row) === touchDragParentKey && row.sibIdx === touchDragOver);
		if (targetIndex < 0) return null;
		const targetLevel = allRows[targetIndex].level;
		const visibleIds = new Set(visibleRows.map(({ item }) => item.id));
		let lastVisibleId: string | null = null;
		// Use the complete tree for the boundary: filters can hide the next parent
		// while leaving its children visible, and those belong to another subtree.
		for (let index = targetIndex; index < allRows.length && (index === targetIndex || allRows[index].level > targetLevel); index++) {
			if (visibleIds.has(allRows[index].item.id)) lastVisibleId = allRows[index].item.id;
		}
		return lastVisibleId;
	}

	function startItemDrag(e: PointerEvent, sibIdx: number, parentKey: string) {
		if (!canEditList) return;
		e.stopPropagation();
		cancelLongPress();
		touchDragFrom = sibIdx;
		touchDragOver = sibIdx;
		touchDragParentKey = parentKey;
	}

	$effect(() => {
		if (touchDragFrom === null) return;
		const sourceListId = listId;
		const sourceFolderId = viewFolderId;
		const contextVersion = listContextVersion;
		function onMove(e: PointerEvent) {
			e.preventDefault();
			const el = document.elementFromPoint(e.clientX, e.clientY);
			const row = el?.closest('[data-sibling-index]') as HTMLElement | null;
			if (row?.dataset.siblingIndex !== undefined && row.dataset.parentKey === touchDragParentKey) {
				touchDragOver = parseInt(row.dataset.siblingIndex, 10);
			}
		}
		function onEnd() {
			if (canEditList && sourceListId === listId && contextVersion === listContextVersion && touchDragFrom !== null && touchDragOver !== null && touchDragFrom !== touchDragOver && touchDragParentKey !== null) {
				const parentId = touchDragParentKey === '__top__' ? null : touchDragParentKey;
				reorderSiblings(sourceListId, parentId, touchDragFrom, touchDragOver, sourceFolderId);
			}
			onCancel();
		}
		function onCancel() {
			touchDragFrom = null;
			touchDragOver = null;
			touchDragParentKey = null;
		}
		document.addEventListener('pointermove', onMove, { passive: false });
		document.addEventListener('pointerup', onEnd, { once: true });
		document.addEventListener('pointercancel', onCancel, { once: true });
		return () => {
			// Always remove listeners regardless of drag state — if the effect
			// re-runs while a drag is in flight the old listeners must be cleaned up.
			document.removeEventListener('pointermove', onMove);
			document.removeEventListener('pointerup', onEnd);
			document.removeEventListener('pointercancel', onCancel);
		};
	});

	// ── Type conversion ───────────────────────────────────────────────────────────
	function toggleType() {
		if (!canEditList || !listMeta) return;
		// Dismiss any open keypad before switching type
		pricingItemId = null; priceBuffer = '';
		qtyItemId = null; qtyBuffer = '';
		updateList(listId, { type: listMeta.type === 'plain' ? 'priced' : 'plain' });
	}

	const isPriced = $derived(listMeta?.type === 'priced');

	// ── Copy as TSV (for pasting into Google Sheets) ──────────────────────────────
	let showHeaderMenu = $state(false);
	let showCopySubmenu = $state(false);
	let menuStyle = $state('');

	// ── Tree-order navigation ────────────────────────────────────────────────────
	const navIndex = $derived(orderedLists.findIndex((l) => l.id === listId));
	const navTotal = $derived(orderedLists.length);
	function navTo(delta: number) {
		if (navTotal < 2) return;
		const next = (navIndex + delta + navTotal) % navTotal;
		onOpenList(orderedLists[next].id);
	}
	let copyStatus = $state<'idle' | 'copied' | 'error'>('idle');
	let copyMessage = $state('');

	async function copyAsTSV() {
		const name = listMeta?.name ?? 'List';
		const modified = fmtDate(listMeta?.updatedAt);
		const created  = fmtDate(listMeta?.createdAt);

		const rows: string[] = [];

		// Sentinel start
		rows.push(`--- START: ${name} ---`);

		// Metadata row: name | Modified | date | Created | date
		rows.push(`${name}\tModified\t${modified}\tCreated\t${created}`);

		// Blank separator
		rows.push('');

		// Column header
		if (isPriced) {
			rows.push('Done\tPrice\tQty\tItem');
		} else {
			rows.push('Done\tItem');
		}

		// Data rows
		for (const { item, level } of treeItems) {
			const indent = '\t'.repeat(level);
			const itemName = indent + item.name;
			if (item.heading) {
				rows.push(isPriced ? `\t\t\t${itemName}` : `\t${itemName}`);
			} else if (item.note) {
				rows.push(isPriced ? `\t\t\t${itemName}` : `\t${itemName}`);
			} else if (isPriced) {
				const price = item.price !== null ? (item.price).toFixed(2) : '';
				const qty = item.qty !== null ? String(item.qty) : '1';
				const done = doneLabel(item);
				rows.push(`${done}\t${price}\t${qty}\t${itemName}`);
			} else {
				const done = doneLabel(item);
				rows.push(`${done}\t${itemName}`);
			}
		}

		// Blank rows (⌈items / 3⌉) for extra entries
		const blankCount = Math.ceil(treeItems.length / 3);
		for (let i = 0; i < blankCount; i++) rows.push(isPriced ? '\t\t\t' : '\t');

		// SUMPRODUCT(Price × Qty) row for priced lists — relative to current row so it
		// works regardless of where the user pastes in the sheet.
		// Price = col B, Qty = col C; data starts span rows above the Total row.
		if (isPriced) {
			const span = treeItems.length + blankCount;
			rows.push(`\t=SUMPRODUCT(INDIRECT("B"&(ROW()-${span})&":B"&(ROW()-1)),INDIRECT("C"&(ROW()-${span})&":C"&(ROW()-1)))\t\tTotal`);
		}

		// Sentinel end
		rows.push(`--- END: ${name} ---`);

		const tsv = rows.join('\n');
		try {
			await navigator.clipboard.writeText(tsv);
			copyMessage = '✓ Copied! Paste into Google Sheets.';
			copyStatus = 'copied';
			setTimeout(() => { copyStatus = 'idle'; }, 2000);
		} catch {
			copyMessage = '✗ Clipboard access denied.';
			copyStatus = 'error';
			setTimeout(() => { copyStatus = 'idle'; }, 3000);
		}
		showHeaderMenu = false;
	}

	// ── Copy as journal ───────────────────────────────────────────────────────────
	function fmtJournalDate(iso: string | null | undefined): string {
		if (!iso) return '';
		const d = new Date(iso);
		const day = d.getDate();
		const month = d.getMonth() + 1;
		const year = d.getFullYear();
		const hours = d.getHours();
		const minutes = d.getMinutes();
		const ampm = hours >= 12 ? 'PM' : 'AM';
		const h12 = hours % 12 || 12;
		const mm = String(minutes).padStart(2, '0');
		return `${day}/${month}/${year} ${h12}:${mm}${ampm}`;
	}

	async function copyAsJournal() {
		const lines: string[] = [];
		const journalItems = treeItems
			.map(({ item }) => item)
			.filter((item) => !item.heading)
			.sort((a, b) => {
				const tA = a.createdAt ? new Date(a.createdAt).getTime() : Infinity;
				const tB = b.createdAt ? new Date(b.createdAt).getTime() : Infinity;
				return (isNaN(tA) ? Infinity : tA) - (isNaN(tB) ? Infinity : tB);
			});

		for (const item of journalItems) {
			const dateStr = fmtJournalDate(item.createdAt);
			const prefix = dateStr ? `${dateStr} ` : '';
			lines.push(`  * ${prefix}${item.name}`);
		}
		const text = lines.join('\n');
		try {
			await navigator.clipboard.writeText(text);
			copyMessage = '✓ Copied as journal!';
			copyStatus = 'copied';
			setTimeout(() => { copyStatus = 'idle'; }, 2000);
		} catch {
			copyMessage = '✗ Clipboard access denied.';
			copyStatus = 'error';
			setTimeout(() => { copyStatus = 'idle'; }, 3000);
		}
		showHeaderMenu = false;
	}

	$effect(() => {
		if (!showHeaderMenu) return;
		function dismiss(e: PointerEvent) {
			const el = e.target as HTMLElement | null;
			if (!el?.closest('.header-menu-wrap') && !el?.closest('.header-menu')) showHeaderMenu = false;
		}
		function onScroll() {
			showHeaderMenu = false;
		}
		document.addEventListener('pointerdown', dismiss, { capture: true });
		document.addEventListener('scroll', onScroll, { capture: true, passive: true });
		return () => {
			document.removeEventListener('pointerdown', dismiss, { capture: true });
			document.removeEventListener('scroll', onScroll, { capture: true });
		};
	});

	// If a peer deletes the item currently being priced or named, clear stale state
	$effect(() => {
		const ids = new Set([...items.map((i) => i.id), ...viewFolders.map((folder) => folder.id)]);
		untrack(() => {
			if (pricingItemId !== null && !ids.has(pricingItemId)) {
				pricingItemId = null;
				priceBuffer = '';
			}
			if (qtyItemId !== null && !ids.has(qtyItemId)) {
				qtyItemId = null;
				qtyBuffer = '';
			}
			if (editingId !== null && !ids.has(editingId)) {
				cancelEdit();
			}
			if (infoItem !== null && !ids.has(infoItem.id)) {
				infoItem = null;
			}
			if (fullScreenNoteId !== null && !ids.has(fullScreenNoteId)) fullScreenNoteId = null;
			if (copyLinksItemId !== null && !ids.has(copyLinksItemId)) copyLinksItemId = null;
			if (newItemParentId !== null && !ids.has(newItemParentId)) newItemParentId = null;
			if (parentHereId !== null && !treeItems.some(({ item, level }) => item.id === parentHereId && !item.heading && level < 2)) cancelParentHere();
			// Also clear any selected IDs that no longer exist
			if (selectedIds.size > 0) {
				const next = new Set([...selectedIds].filter((id) => ids.has(id)));
				if (next.size !== selectedIds.size) selectedIds = next;
			}
		});
	});

	// ── Scroll-shrink favourites bar ──────────────────────────────────────────────
	// The fav-bar lives inside .item-list as its first child so it scrolls away
	// naturally — no JS listener, no layout feedback loop.
	let itemListEl: HTMLElement | null = null;

	// ── Confirmation dialogs ─────────────────────────────────────────────────────
	let confirmMsg = $state('');
	let confirmLabel = $state('Delete');
	let confirmAction = $state<(() => void) | null>(null);
	function tName(name: string) {
		if (!name) return '';
		return name.length > 30 ? name.slice(0, 30) + '…' : name;
	}

	function askDelete(msg: string, action: () => void, label = 'Delete') {
		if (!canEditList) return;
		const sourceListId = listId;
		const contextVersion = listContextVersion;
		confirmMsg = msg;
		confirmLabel = label;
		confirmAction = () => {
			if (canEditList && sourceListId === listId && contextVersion === listContextVersion) action();
		};
	}

	// ── Info dialog ───────────────────────────────────────────────────────────
	let infoItem = $state<Item | null>(null);
	let fullScreenNoteId = $state<string | null>(null);
	const fullScreenNoteItem = $derived(items.find((item) => item.id === fullScreenNoteId) ?? null);

	// ── Copy-link dialog ─────────────────────────────────────────────────────
	let copyLinksItemId = $state<string | null>(null);
	const copyLinksItem = $derived(items.find((item) => item.id === copyLinksItemId) ?? null);

	function copyItemLinks(links: string[]) {
		if (links.length === 1) {
			navigator.clipboard.writeText(links[0]).catch(() => {
				const ta = document.createElement('textarea');
				ta.value = links[0];
				ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
				document.body.appendChild(ta);
				ta.select();
				try { document.execCommand('copy'); } catch { /* ignore */ }
				document.body.removeChild(ta);
			});
		}
	}

	// ── Internal item/list/folder refs ────────────────────────────────────────────
	let allItemsById = $derived.by(() => {
		try {
			const map = new Map<string, Item>();
			for (const i of allItemsAll) map.set(i.id, i);
			return map;
		} catch { return new Map<string, Item>(); }
	});

	let showWikiModal = $state(false);
	let wikiInitialPage = $state('start');

	const existingWikiPages = $derived.by(() => {
		void docState.version;
		try {
			const wikiMap = getDoc().getMap('wiki');
			const set = new Set<string>();
			for (const key of wikiMap.keys()) {
				set.add(key);
			}
			return set;
		} catch {
			return new Set<string>();
		}
	});

	function openWikiPage(pageSlug: string) {
		wikiInitialPage = slugifyWikiPage(pageSlug);
		showWikiModal = true;
	}

	function resolveRefName(type: string, id: string): string {
		if (type === 'list-ref') return allLists.find(l => l.id === id)?.name ?? '…';
		if (type === 'folder-ref') return allFolders.find(f => f.id === id)?.name ?? '…';
		if (type === 'wiki-ref') {
			try {
				const p = readWikiPage(getDoc(), id);
				if (p?.title) return `📖 ${p.title}`;
				if (id.startsWith('item:')) {
					const itemId = id.slice(5).trim();
					const name = allItemsById.get(itemId)?.name;
					if (name) return `📖 ${name}`;
				}
				if (id.startsWith('list:')) {
					const lid = id.slice(5).trim();
					const name = allLists.find(l => l.id === lid)?.name;
					if (name) return `📖 ${name}`;
				}
				return `📖 ${id}`;
			} catch {
				return `📖 ${id}`;
			}
		}
		return allItemsById.get(id)?.name ?? '…';
	}

	function navigateToRef(type: string, id: string) {
		if (type === 'list-ref') { onOpenList(id); return; }
		if (type === 'folder-ref') { onNavigateTo?.(id); return; }
		if (type === 'wiki-ref') { openWikiPage(id); return; }
		const target = allItemsById.get(id);
		if (target) openItem(target);
	}

	function getRefHref(type: string, id: string): string {
		if (type === 'wiki-ref') return `#wiki:${encodeURI(slugifyWikiPage(id))}`;
		if (type === 'list-ref') return `#l/${encodeURIComponent(id)}`;
		if (type === 'folder-ref') return `#f/${encodeURIComponent(id)}`;
		if (type === 'item-ref') return `#item:${encodeURIComponent(id)}`;
		return '#';
	}

	function copyRefToClipboard(id: string) {
		const text = `[[item:${id}]]`;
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

	function fmtDate(iso: string | null | undefined): string {
		if (!iso) return 'Unknown';
		return new Date(iso).toLocaleString(undefined, {
			day: 'numeric', month: 'short', year: 'numeric',
			hour: '2-digit', minute: '2-digit'
		});
	}

	// Pre-effects can run during initialization; keep this below all referenced state.
	// Invalidate asynchronous work and stale editors before changing list/document views.
	$effect.pre(() => {
		void listId; // track prop change
		void viewFolderId; // each folder is its own view
		void listExists;
		void commitState.isHistorical;
		void commitState.commitId;
		untrack(() => {
			listContextVersion++;
			cancelLongPress();
			copyStatus = 'idle';
			editingId = null;
			inputMode = 'add';
			universalValue = '';
			newItemParentId = null;
			parentHereId = null;
			resetAddMode();
			folderMoveDestination = undefined;
			pricingItemId = null;
			priceBuffer = '';
			qtyItemId = null;
			qtyBuffer = '';
			selectedIds = new Set();
			selectionMode = false;
			showSelectionPanel = false;
			selectedMoveMark = '';
			markMoveError = '';
			touchDragFrom = null;
			touchDragOver = null;
			touchDragParentKey = null;
			confirmAction = null;
			showUndoConfirm = false;
			infoItem = null;
			fullScreenNoteId = null;
			copyLinksItemId = null;
			showHeaderMenu = false;
			// Reset scroll-shrink when switching lists — set scrollTop to 0;
			// the scroll listener will fire and restore max-height to fullHeight automatically.
			if (itemListEl) itemListEl.scrollTop = 0;
		});
	});

	// ── Scroll anchor: compensate when summary bar grows/shrinks ─────────────────
	// Svelte 5 $effect runs AFTER the DOM update, so both before/after would be
	// identical if we measured there. Instead:
	//   $effect.pre  — runs synchronously BEFORE the DOM update → capture anchor
	//   $effect      — runs AFTER the DOM update → apply correction in same frame
	let _anchorEl: HTMLElement | null = null;
	let _anchorTop = 0;

	$effect.pre(() => {
		// Track checkedCount so this re-runs on every check/uncheck.
		void checkedCount;
		if (!itemListEl) return;
		const row = itemListEl.querySelector('[data-sibling-index]') as HTMLElement | null;
		_anchorEl = row;
		_anchorTop = row ? row.getBoundingClientRect().top : 0;
	});

	$effect(() => {
		// Track checkedCount so this re-runs in sync with $effect.pre above.
		void checkedCount;
		if (!_anchorEl || !itemListEl) return;
		const delta = _anchorEl.getBoundingClientRect().top - _anchorTop;
		if (delta !== 0) itemListEl.scrollTop += delta;
	});
	let screenEl = $state<HTMLElement | null>(null);
	let headerEl = $state<HTMLElement | null>(null);

	let mobileHomeBtnEl = $state<HTMLElement | null>(null);

	// Start the toolbar scrolled so the home button (after the breadcrumb) sits at
	// the left edge of the screen. Buttons at the far right may then run off-screen.
	// When the home button is hidden (wide screens), fall back to the right end.
	function scrollHeaderToHome() {
		if (!headerEl) return;
		const btn = mobileHomeBtnEl;
		if (btn && btn.getClientRects().length > 0) {
			const offset = btn.getBoundingClientRect().left - headerEl.getBoundingClientRect().left;
			// Leave a small gap so the button isn't flush against the screen edge.
			headerEl.scrollLeft = Math.max(0, headerEl.scrollLeft + offset - 3);
		} else {
			headerEl.scrollLeft = headerEl.scrollWidth;
		}
	}

	$effect(() => {
		void listId;
		if (headerEl) {
			scrollHeaderToHome();
			requestAnimationFrame(scrollHeaderToHome);
		}
	});
</script>

<svelte:window onkeydown={handleGlobalKeydown} onstorage={refreshDestinationMarks} />

<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
<div class="screen" bind:this={screenEl} class:has-keypad={(pricingItemId || qtyItemId) && isPriced} style="--list-color:{listMeta?.color ?? 'var(--text)'}">
	<!-- Header -->
	<header bind:this={headerEl}>
		<div class="header-row1">
		<Breadcrumb items={breadcrumbItems} searchLabel={savedSearch} {onRestoreSearch} />
		{#if !highlightItemId && onReturnNearby && settings.showNearbyReturnLink}
			<a class="nearby-return-link" href="#nearby" aria-label="Back to nearby errands"
				title="Back to nearby errands" onclick={(e) => { e.preventDefault(); onReturnNearby?.(); }}>🚗</a>
		{/if}
		</div>
		<div class="header-row2">
		<button
			type="button"
			class="mobile-home-btn"
			bind:this={mobileHomeBtnEl}
			onclick={onHome}
			aria-label="Home"
			title="Home"
		>
			<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" />
			</svg>
		</button>
		<button
			class="list-fav-btn"
			class:active={listMeta?.favourite}
			onclick={() => { if (canEditList && listMeta) toggleFavourite('list', listId); }}
			aria-label={listMeta?.favourite ? 'Unfavourite list' : 'Favourite list'}
			title={listMeta?.favourite ? 'Unfavourite list' : 'Favourite list'}
			disabled={!canEditList}
			style={commitState.isHistorical ? 'cursor: default' : ''}
		>★</button>
		<button
			class="list-done-btn"
			onclick={() => { if (listMeta && !commitState.isHistorical) updateList(listId, { done: !listMeta.done }); }}
			aria-label={listMeta?.done ? 'Mark list incomplete' : 'Mark list complete'}
			title={listMeta?.done ? 'Mark list incomplete' : 'Mark list complete'}
			disabled={!canEditList}
			style={commitState.isHistorical ? 'cursor: default; opacity: 0.7' : ''}
		>{listMeta?.done ? '☑' : '☐'}</button>
		<div class="header-menu-wrap">
			<button type="button" class="type-btn" onclick={(e) => {
				showCopySubmenu = false;
				showHeaderMenu = !showHeaderMenu;
				if (showHeaderMenu) {
					const rect = e.currentTarget.getBoundingClientRect();
					const MARGIN = 8;
					const ESTIMATED_WIDTH = 250;
					if (rect.left + ESTIMATED_WIDTH > window.innerWidth - MARGIN) {
						const rightDist = window.innerWidth - rect.right;
						if (rect.right < ESTIMATED_WIDTH + MARGIN) {
							menuStyle = `top: ${rect.bottom + 4}px; right: ${MARGIN}px; left: auto;`;
						} else {
							menuStyle = `top: ${rect.bottom + 4}px; right: ${rightDist}px; left: auto;`;
						}
					} else {
						menuStyle = `top: ${rect.bottom + 4}px; left: ${Math.max(MARGIN, rect.left)}px; right: auto;`;
					}
				}
			}} aria-label="More options" aria-haspopup="menu" aria-expanded={showHeaderMenu}>
				<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
					<circle cx="12" cy="5" r="2" />
					<circle cx="12" cy="12" r="2" />
					<circle cx="12" cy="19" r="2" />
				</svg>
			</button>
		</div>
		<button
			type="button"
			class="browse-view-btn"
			class:active={browseView}
			onclick={() => browseView = !browseView}
			aria-label="Browse view"
			aria-pressed={browseView}
			title={browseView ? 'Turn browse view off' : 'Turn browse view on'}
		>
			<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
			</svg>
		</button>
		{#if onOpenNearby}
			<a
				href="#nearby"
				class="browse-view-btn nearby-open-btn"
				onclick={(e) => { if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); onOpenNearby?.(); }}
				aria-label="Nearby errands"
				title="Nearby errands"
			>🚗</a>
		{/if}
		<div class="header-right">
			{#if navTotal > 1}
				<div class="nav-strip">
					<button class="nav-btn" onclick={() => navTo(-1)} aria-label="Previous list">‹</button>
					<span class="nav-count">{navIndex + 1} / {navTotal}</span>
					<button class="nav-btn" onclick={() => navTo(1)} aria-label="Next list">›</button>
				</div>
			{/if}
		</div>
		</div>
	</header>

	{#if commitState.isHistorical}
		<div class="historical-banner">
			<span>Viewing historical commit (read-only)</span>
			<button onclick={exitCommitView}>Exit</button>
		</div>
	{/if}

	{#if copyStatus !== 'idle'}
		<div class="copy-toast" class:error={copyStatus === 'error'}>
			{copyMessage}
		</div>
	{/if}

	<!-- Universal input bar: always present so iOS keyboard opens at a fixed position -->
	{#if !commitState.isHistorical && ((!pricingItemId && !qtyItemId) || !isPriced)}
		<div class="universal-bar">
			<!-- form fires submit on iOS keyboard return/tick, more reliable than keydown -->
			<form
				class="universal-row"
				onsubmit={(e) => { e.preventDefault(); inputMode === 'edit' ? submitEditName() : addItem(); }}
			>
				{#if browseView}
					<div class="favourite-nav" aria-label="Favourite navigation" role="group">
						<button
							type="button"
							onclick={() => navigateFavourite(-1)}
							onkeydown={(e) => e.stopPropagation()}
							disabled={!previousFavourite}
							aria-label="Previous favourite"
							title={previousFavourite ? `Previous favourite: ${previousFavourite.item.name}` : 'No previous favourite'}
						>‹</button>
						<button
							type="button"
							class="favourite-position"
							onclick={() => navigateFavourite(1)}
							onkeydown={(e) => e.stopPropagation()}
							disabled={!nextFavourite}
							aria-label={favouritePosition ? `Next favourite (current position ${favouritePosition} of ${favouriteItems.length})` : 'Next favourite (current list is not a favourite)'}
							title={nextFavourite ? `Next favourite: ${nextFavourite.item.name}` : 'No next favourite'}
						>{favouritePosition || '–'}</button>
					</div>
				{/if}
				<div class="input-wrap">
					<textarea
						bind:this={universalInputEl}
						class="universal-input"
						class:editing={inputMode === 'edit'}
						class:has-toggle={inputMode !== 'edit'}
						placeholder={inputMode === 'edit' ? 'Edit name…' : addingFolder ? 'Add folder…' : addParentId ? (newItemIsNote ? 'Add subnote…' : 'Add subtask…') : (newItemIsNote ? 'Add note…' : 'Add item…')}
						bind:value={universalValue}
						rows="1"
						enterkeyhint="done"
						oninput={() => { resizeUniversal(); updateTagSuggestions(); }}
						onkeydown={(e) => {
							if (e.key === 'Escape') { if (tagSuggestions.length) { tagSuggestions = []; e.preventDefault(); return; } cancelEdit(); }
							if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); inputMode === 'edit' ? submitEditName() : addItem(); tagSuggestions = []; }
						}}
						onblur={() => setTimeout(() => { tagSuggestions = []; }, 150)}
					></textarea>
					{#if inputMode === 'edit'}
						<button type="button" class="input-clear" onclick={cancelEdit} aria-label="Cancel edit">✕</button>
					{:else}
						<button type="button" class="type-toggle-btn" class:is-note={newItemIsNote && !addingFolder} class:is-folder={addingFolder} onpointerdown={(e) => {
							if (!canEditList) return;
							e.preventDefault();
							// Todo → Note → Folder → Todo. Folders cannot be subtasks.
							if (addParentId === null && newItemIsNote && !newItemIsFolder) {
								newItemIsFolder = true;
							} else {
								newItemIsNote = addingFolder ? false : !newItemIsNote;
								newItemIsFolder = false;
							}
							// Remember the choice for this list or folder; subtasks and Parent here do not change it.
							if (addParentId === null && listMeta) saveAddMode(listId, viewFolderId, addingFolder ? 'folder' : newItemIsNote ? 'note' : 'todo');
							focusInput();
						}} aria-label={addingFolder ? 'Adding a folder. Switch to todo' : newItemIsNote ? (addParentId === null ? 'Adding a note. Switch to folder' : 'Adding a note. Switch to todo') : 'Adding a todo. Switch to note'} title="Switch between todo, note and folder">{addingFolder ? '📁' : newItemIsNote ? '📝' : '☑'}</button>
					{/if}
				</div>

			</form>
			{#if tagSuggestions.length > 0}
			<div class="tag-autocomplete">
				{#each tagSuggestions as tag}
					<button class="tag-ac-item" onpointerdown={(e) => { e.preventDefault(); applyTagSuggestion(tag); }}>#{tag}</button>
				{/each}
			</div>
		{/if}
		{#if newItemParentId}
				<div class="subtask-hint">
					{newItemIsNote ? '📝 Subnote' : '➕ Subtask'} → <em>{items.find((i) => i.id === newItemParentId)?.name ?? '…'}</em>
					<button type="button" onclick={() => { newItemParentId = null; resetAddMode(); universalValue = ''; }} aria-label="Cancel">✕</button>
				</div>
			{/if}
		</div>
	{/if}

	{#if parentHereItem && !commitState.isHistorical}
		<div class="summary-bar parent-here-bar">
			<span class="parent-here-label">Parent: <strong>{tName(parentHereItem.name)}</strong></span>
			<button class="bulk-btn sel-done-btn" onclick={cancelParentHere} aria-label="Cancel Parent here">✕ Cancel</button>
		</div>
	{/if}

	<!-- Summary bar / Selection bar -->
	{#if selectionMode && !commitState.isHistorical}
		<div class="summary-bar selection-bar">
			<span class="sel-count">{selectedIds.size} selected</span>
			<button
				class="bulk-btn sel-helper-btn"
				onclick={toggleSelectIncomplete}
				title="Toggle selection of all incomplete items"
			>☐ Incomplete</button>
			<button
				class="bulk-btn icon-btn"
				onclick={copySelectedAsText}
				disabled={selectedIds.size === 0}
				title="Copy selected items as plain text"
				aria-label="Copy selected items as plain text"
			><span aria-hidden="true">📋</span></button>
			<button
				class="bulk-btn icon-btn rollover-btn"
				onclick={() => openRolloverModal('selected')}
				disabled={!canEditList || selectedIds.size === 0}
				title="Move selected items to next day / list…"
				aria-label="Move selected items to next day / list…"
			><span aria-hidden="true">⏭</span></button>
			<!-- Only with a destination list: otherwise ⏭ already opens the move dialog. -->
			{#if folderMoveTarget && folderMoveTarget.id !== listId}
				<button
					class="bulk-btn icon-btn sel-folder-move-btn"
					onclick={moveSelectedToFolderEdge}
					disabled={!canEditList || selectedIds.size === 0}
					title={folderMoveLabel}
					aria-label={folderMoveLabel}
				><span aria-hidden="true">{settings.addListPosition === 'top' ? '⤒' : '⤓'}</span></button>
			{/if}
			<button class="bulk-btn sel-view-btn" onclick={() => showSelectionPanel = !showSelectionPanel}>
				{showSelectionPanel ? '▾ Hide list' : '▸ View list'}
			</button>
			<button class="bulk-btn sel-done-btn" onclick={exitSelectionMode}>✕ Done</button>
		</div>
	{:else if !browseView}
	<div class="summary-bar">
		{#if isPriced}
			<span>Total: <strong>{formatPrice(total)}</strong></span>
		{/if}
		<span class="check-counts">✓ {checkedCount} / ✗ {uncheckedCount}</span>
		{#if !commitState.isHistorical && canEditList}
			<button
				class="bulk-btn icon-btn rollover-btn"
				onclick={() => openRolloverModal()}
				title="Move items to next day / list"
				aria-label="Move items to next day / list"
			><span aria-hidden="true">⏭</span></button>
		{/if}
		{#if items.some((i) => hasAnyChecked(i))}
			{#if !commitState.isHistorical}
			<button class="bulk-btn icon-btn" onclick={bulkUncheck} title={selectedIds.size > 0 ? 'Uncheck selected' : 'Uncheck all'} aria-label={selectedIds.size > 0 ? 'Uncheck selected' : 'Uncheck all'}>☐</button>
			{/if}
		{/if}
		{#if delCheckedCount > 0}
			{#if !commitState.isHistorical}
			<button class="bulk-btn icon-btn danger" onclick={() => askDelete(
				selectedIds.size > 0
					? `Delete ${delCheckedCount} checked item(s)?`
					: `Delete all ${checkedCount} checked item(s)?`,
				bulkDeleteChecked
			)} title={selectedIds.size > 0 ? 'Delete selected checked' : 'Delete all checked'} aria-label={selectedIds.size > 0 ? 'Delete selected checked' : 'Delete all checked'}>🗑</button>
			{/if}
		{/if}
		{#if items.some((i) => isDone(i))}
			<button
				class="bulk-btn filter-btn"
				class:filter-active={filterView !== 'all'}
				onclick={cycleFilter}
				disabled={!canEditList}
				title="Filter: show all, unchecked only, or checked only"
			>{filterView === 'all' ? 'All' : filterView === 'unchecked' ? '✗ only' : '✓ only'}</button>
		{/if}
	</div>
	{/if}

	<!-- Selection panel (shown when selectionMode && showSelectionPanel) -->
	{#if selectionMode && showSelectionPanel && !commitState.isHistorical}
		<div class="selection-panel">
			{#if selectedIds.size === 0}
				<p class="sel-empty">No items selected yet. Tap the ◇ next to each item to select it.</p>
			{:else}
				<div class="sel-move-section">
					<FavouriteDestinationPicker
						label="Move to folder in this list"
						placeholder="Search folders in this list…"
						listLabel="Folders in this list"
						disabledLabel="Unavailable"
						options={folderMoveOptions}
						bind:value={folderMoveDestination}
					/>
					<button class="sel-move-btn" disabled={folderMoveDestination == null || !canEditList} onclick={moveSelectedToListFolder}>Move {selectedIds.size} selected</button>
				</div>
				<div class="sel-move-section">
					<label for="move-destination-mark">Move to mark</label>
					{#if compatibleMoveMarks.length > 0}
						<div class="sel-move-controls">
							<select id="move-destination-mark" bind:value={selectedMoveMark} onchange={() => markMoveError = ''}>
								{#each compatibleMoveMarks as mark}<option value={mark.name}>{mark.label}</option>{/each}
							</select>
							<button class="sel-move-btn" disabled={!selectedMoveMark || !canEditList} onclick={moveSelectedToMark}>Move {selectedIds.size} selected</button>
						</div>
						<p class="sel-move-hint">Selected parents move with their subtasks and subnotes. Folders move with everything in them.</p>
					{:else}
						<p class="sel-move-hint">No compatible marked destinations. Mark a list using its menu.</p>
					{/if}
					{#if markMoveError}<p class="sel-move-error" role="alert">{markMoveError}</p>{/if}
				</div>
				<ul class="sel-item-list">
					{#each selectedRows as row (row.item.id)}
						<li class="sel-item-row">
							<button class="sel-item-deselect" onclick={() => toggleSelectionItem(row.item.id)} aria-label="Deselect">✕</button>
							<span class="sel-item-name">{row.folder ? '📁 ' : ''}{row.item.name}</span>
						</li>
					{/each}
				</ul>
				<button class="sel-delete-btn" onclick={() => askDelete(
					selectedFolders.some(folderHasContents)
						? `Delete ${selectedIds.size} selected entries, including everything inside the selected folders?`
						: `Delete ${selectedIds.size} selected item(s)?`,
					deleteSelected
				)}>🗑 Delete {selectedIds.size} selected</button>
			{/if}
		</div>
	{/if}

	<!-- Item list (pin-bar and fav-bar are first children — they scroll away naturally) -->
	<div class="item-list" bind:this={itemListEl}>
		{#if !browseView && allPinnedItems.length > 0}
			<!-- svelte-ignore a11y_no_noninteractive_tabindex: Make the scrollable region keyboard accessible. -->
			<div class="pin-bar" role="region" aria-label="Pinned items" tabindex="0">
				<span class="pin-label">📍</span>
				{#each allPinnedItems as pItem}
					{@const inThisList = pItem.listId === listId}
					{@const pItemList = allLists.find((l) => l.id === pItem.listId)}
					{@const pItemFolder = allFolders.find((f) => f.id === pItemList?.folderId)}
					<span
						class="pin-chip"
						class:pin-chip-checked={!pItem.heading && !pItem.note && isItemDone(pItem, pItemFolder)}
						class:pin-chip-foreign={!inThisList}
					>
						{#if !commitState.isHistorical}
						<button
							class="pin-chip-unpin"
							onclick={() => askDelete(`Unpin "${tName(pItem.name)}"?`, () => updateItem(pItem.id, { pinned: false }), 'Unpin')}
							title="Unpin"
							aria-label="Unpin"
						>📍</button
						>{/if}<button
							class="pin-chip-label"
							disabled={commitState.isHistorical && inThisList && !pItem.heading && !pItem.note}
							onclick={() => {
								if (inThisList && !pItem.heading && !pItem.note) toggleDone(pItem);
								else openItem(pItem);
							}}
							title={inThisList ? pItem.name : `${pItem.name} — ${pItemList?.name ?? '…'}`}
						>{pItem.name}{#if !inThisList}<span class="pin-chip-list"> ({pItemList?.name ?? '…'})</span>{/if}</button>
					</span>
				{/each}
			</div>
		{/if}
		{#if !browseView && favouriteEntries.length > 0}
			<div class="fav-bar" role="group" aria-label="Favourites">
				<FavouritesBar
					entries={favouriteEntries}
					folders={allFolders}
					bind:favouriteFolderId
					activeListId={listId}
					onRearrange={commitState.isHistorical ? undefined : onOpenFavouritesOrder}
					onOpenFolder={onNavigateTo}
					{onOpenList}
				/>
			</div>
		{/if}
		{#snippet dokuwikiBadge(item: Item)}{@const dw = item.dokuwiki ? dokuwikiBadges.get(item.id) : undefined}{#if dw}<button type="button" class="dokuwiki-badge dokuwiki-{dw.badge}" title={dw.title} aria-label={dw.title} onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onkeydown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); cancelLongPress(); onDokuWikiBadge(item, dw); }}>{dw.badge === 'written' ? '✅' : dw.badge === 'pending' ? '⏳' : dw.badge === 'auth' ? '🔑' : '⚠️'}</button>{/if}{/snippet}
		{#snippet checkControl(item: Item)}
			{#if commitState.isHistorical}
				{#if folderCheckboxes.length > 0}
					<div class="chip-row">
						{#each folderCheckboxes as cb}
							<button class="chip-btn" class:chip-checked={isChecked(item, cb.id)} title={cb.name} style="cursor: default; opacity: 0.7" aria-label={cb.name} disabled>{chipLabel(cb.name)}</button>
						{/each}
					</div>
				{:else}
					<button class="check-btn" class:cancelled-check={item.cancelled} style="cursor: default; opacity: 0.7" disabled aria-label={item.cancelled ? 'Cancelled' : undefined}>{item.cancelled ? '☒' : item.checked ? '☑' : '☐'}</button>
				{/if}
			{:else if selectionMode}
				<button
					class="check-btn sel-check"
					class:sel-checked={selectedIds.has(item.id)}
					onclick={() => toggleSelectionItem(item.id)}
					aria-label={selectedIds.has(item.id) ? 'Deselect' : 'Select'}
				>{selectedIds.has(item.id) ? '◆' : '◇'}</button>
			{:else if item.cancelled}
				<button
					class="check-btn cancelled-check"
					onclick={() => { if (canEditList) setItemCancelled(item.id, false); }}
					aria-label="Cancelled. Reopen"
					title="Cancelled. Tap to reopen"
				>☒</button>
			{:else if folderCheckboxes.length > 0}
				<div class="chip-row">
					{#each folderCheckboxes as cb}
						<button
							class="chip-btn"
							class:chip-checked={isChecked(item, cb.id)}
							onclick={() => toggleItemCheckbox(item, cb.id)}
							title={cb.name}
							aria-label={`${cb.name}: ${isChecked(item, cb.id) ? 'Uncheck' : 'Check'}`}
						>{chipLabel(cb.name)}</button>
					{/each}
				</div>
			{:else}
				<button
					class="check-btn"
					onclick={() => toggleCheck(item)}
					aria-label={item.checked ? 'Uncheck' : 'Check'}
				>{item.checked ? '☑' : '☐'}</button>
			{/if}
		{/snippet}
		{#snippet nearbyReturnLink(item: Item)}
			{#if highlightItemId === item.id && onReturnNearby && settings.showNearbyReturnLink}
				<a
					class="nearby-return-link"
					href="#nearby"
					aria-label="Back to nearby errands"
					title="Back to nearby errands"
					onclick={(e) => { e.preventDefault(); e.stopPropagation(); onReturnNearby?.(); }}
				>🚗</a>
			{/if}
		{/snippet}
		{#snippet wrappedBills(itemId: string, section: BillSection)}
			{@const view = billIncludes[itemId]?.sectionView(section)}
			<span class="include-inline">{#if !view || view.status === 'loading'}<span class="include-line include-line-muted">Loading bills…</span>{:else if view.status === 'error'}<span class="include-line include-line-muted">{view.message}</span>{:else if view.status === 'unavailable'}<span class="include-line include-line-muted">Section unavailable.</span>{:else if view.entries.length === 0}<span class="include-line include-line-muted">No entries.</span>{:else}{#each view.entries as entry}<span class="include-line"><span class="include-bullet">•</span>{' '}<IncludeText text={entry} {onTagClick} /></span>{/each}{/if}</span>
		{/snippet}
		{#snippet wrappedCalendar(itemId: string, section: CalendarSection)}
			{@const view = calendarIncludes[itemId]?.sectionView(section)}
			<span class="include-inline">{#if !view || view.status === 'loading'}<span class="include-line include-line-muted">Loading calendar events…</span>{:else if view.status === 'error'}<span class="include-line include-line-muted">{view.message}</span>{:else if view.status === 'unavailable'}<span class="include-line include-line-muted">Section unavailable.</span>{:else if view.entries.length === 0}<span class="include-line include-line-muted">No events.</span>{:else}{#each view.entries as entry}<span class="include-line"><IncludeCheckbox href={simpleTodoPageUrl('calendar', base)} completed={entry.completed} /><IncludeText text={calendarLine(entry.label, entry.title)} href={simpleTodoPageUrl('calendar', base)} completed={entry.completed} {onTagClick} />{#if entry.isImportant}{' '}<span class="calendar-important-badge" title="Important (late and unchecked)">⚠️ Important</span>{/if}</span>{/each}{/if}</span>
		{/snippet}
		{#snippet folderRow(folder: ListFolder, sibIdx: number)}
			<div
				id="folder-{folder.id}"
				class="item-row folder-row"
				class:selected={selectedIds.has(folder.id)}
				class:drag-source={touchDragParentKey === '__top__' && sibIdx === touchDragFrom}
				class:drag-above={touchDragParentKey === '__top__' && touchDragOver === sibIdx && touchDragFrom !== null && touchDragFrom > sibIdx}
				class:drag-below={dragBelowId === folder.id}
				data-sibling-index={sibIdx}
				data-parent-key="__top__"
				data-folder-id={folder.id}
			>
				{#if selectionMode && !commitState.isHistorical}
					<button
						class="check-btn sel-check"
						class:sel-checked={selectedIds.has(folder.id)}
						onclick={() => toggleSelectionItem(folder.id)}
						aria-label={selectedIds.has(folder.id) ? 'Deselect' : 'Select'}
					>{selectedIds.has(folder.id) ? '◆' : '◇'}</button>
				{:else}
					<span class="folder-icon" aria-hidden="true">📁</span>
				{/if}
				<div role="button" tabindex="0" onkeydown={activateItemName}
					class="item-name folder-name"
					class:editing={editingId === folder.id}
					aria-label={`Open folder ${folder.name}`}
					onclick={() => selectionMode ? toggleSelectionItem(folder.id) : openListFolder(folder.id)}
					onpointerdown={(e) => { if (!selectionMode) onPointerDown(e, folder.id); }}
					onpointermove={cancelLongPress}
					onpointerup={cancelLongPress}
					onpointercancel={cancelLongPress}
				><span class="item-name-text">{folder.name}</span></div>
				{#if !commitState.isHistorical}
					<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startItemDrag(e, sibIdx, '__top__')}>☰</button>
					<RowMenu items={[
						{ label: '✏️ Rename', action: () => startEditFolderName(folder) },
						{ label: '🏷 Mark', submenu: [
							{ label: '🏷 Mark', action: () => markListFolder(folder) },
							{ label: '🏷 Mark named', action: () => markListFolder(folder, true) }
						] },
						{ label: '📋 Copy JSON', action: () => writeClipboard(viewClipboardJson(new Set([folder.id])), '✓ Copied as JSON!') },
						...getMoveSelectedIntoFolderItem(folder),
						{ label: '🗑 Delete', danger: true, action: () => deleteListFolder(folder) }
					]} />
				{/if}
			</div>
		{/snippet}
		{#if viewFolder}
			<button
				type="button"
				class="item-row folder-up"
				onclick={() => openListFolder(viewFolder?.parentId ?? null)}
				onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
			>
				<span class="folder-icon" aria-hidden="true">↑</span>
				<span class="item-name folder-name">Up</span>
			</button>
		{/if}
		{#each visibleRows as row (row.item.id)}
			{#if row.folder}
				{@render folderRow(row.folder, row.sibIdx)}
			{:else}
			{@const { item, level, sibIdx } = row as TreeItem}
			{@const canAddChildren = !item.heading && level < 2}
			{@const linkParts = parseNameParts(item.name)}
			{@const hasWrappedIncludes = linkParts.some((part) => (part.type === 'bills' || part.type === 'calendar') && part.wrap)}
			{@const includedBillSections = item.heading ? [] : findBillSections(item.name)}
			{@const includedCalendarSections = item.heading ? [] : findCalendarSections(item.name)}
			{@const displayedBillSections = item.heading ? [] : findBillSections(item.name, false)}
			{@const displayedCalendarSections = item.heading ? [] : findCalendarSections(item.name, false)}
			{@const itemLinks = linkParts.filter(p => p.type === 'url').map(p => p.value)}
			{@const parentKey = item.parentId ?? '__top__'}
			<div
				id="item-{item.id}"
				class="item-row"
				class:linked-item={highlightItemId === item.id}
				class:journal-mode={journalMode}
				class:has-bills={displayedBillSections.length > 0 || displayedCalendarSections.length > 0}
				class:cursored={activeCursorId === item.id}
				class:heading={item.heading}
				class:note={item.note}
				class:priced-row={isPriced && !item.heading && !item.note}
				class:checked={isDone(item)}
				class:cancelled={!!item.cancelled}
				class:selected={selectedIds.has(item.id)}
				class:drag-source={touchDragParentKey === parentKey && sibIdx === touchDragFrom}
				class:drag-above={touchDragParentKey === parentKey && touchDragOver === sibIdx && touchDragFrom !== null && touchDragFrom > sibIdx}
				class:drag-below={dragBelowId === item.id}
				data-sibling-index={sibIdx}
				data-parent-key={parentKey}
				data-item-id={item.id}
				style={level > 0 ? `padding-left:calc(var(--row-pad-left) + ${level} * var(--row-indent))` : undefined}
			>
				{#if !item.heading && collapsibleIds.has(item.id)}
					{@const folded = isCollapsed(item.id)}
					<button type="button" class="collapse-toggle" aria-expanded={!folded}
						aria-label={folded ? `Expand ${tName(item.name)}` : `Collapse ${tName(item.name)}`}
						title={folded ? 'Show subtasks and subnotes' : 'Hide subtasks and subnotes'}
						onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }}
						onkeydown={(e) => e.stopPropagation()}
						onclick={(e) => { e.stopPropagation(); setCollapsed(item.id, !folded); }}>{folded ? '▸' : '▾'}</button>
				{:else if !item.heading && collapsibleIds.size > 0}
					<span class="collapse-toggle collapse-spacer" aria-hidden="true"></span>
				{/if}
				{#if item.heading}
					<!-- Heading: full-width bold label, no checkbox, no price -->
					{#if selectionMode}
						{@render checkControl(item)}
					{/if}
					{@render nearbyReturnLink(item)}
					<div role="button" tabindex="0" onkeydown={activateItemName}
						class="item-name heading-name"
						class:editing={editingId === item.id}
						onclick={() => { if (!selectionMode) startEditName(item); else toggleSelectionItem(item.id); }}
					>{#each linkParts as part}{#if part.type === 'url'}<a class="item-url" href={part.value} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()}>{part.value}</a>{:else if part.type === 'tag'}<span class="tag-pill" role="button" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); onTagClick?.(part.value.slice(1)); }}>{part.value}</span>{:else if part.type === 'item-ref' || part.type === 'list-ref' || part.type === 'folder-ref' || part.type === 'wiki-ref'}<a href={getRefHref(part.type, part.value)} class="ref-pill" class:wiki-pill={part.type === 'wiki-ref'} onpointerdown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigateToRef(part.type, part.value); }}>{resolveRefName(part.type, part.value)}</a>{:else if part.type === 'bills'}<a class="ref-pill" class:iconified={part.icon} aria-label={`Bills: ${billSections[part.value]}`} title={`Bills: ${billSections[part.value]}`} href={simpleTodoPageUrl('bills', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">💰</span>{:else}Bills: {billSections[part.value]}{/if}</a>{:else if part.type === 'calendar'}<a class="ref-pill" class:iconified={part.icon} aria-label={`Calendar: ${calendarSections[part.value]}`} title={`Calendar: ${calendarSections[part.value]}`} href={simpleTodoPageUrl('calendar', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">📅</span>{:else}Calendar: {calendarSections[part.value]}{/if}</a>{:else}{part.value}{/if}{/each}{#if existingWikiPages.has('item:' + item.id)}<a href={`#wiki:item:${encodeURIComponent(item.id)}`} class="item-wiki-badge" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); cancelLongPress(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openWikiPage('item:' + item.id); }} title="Open dedicated wiki page" aria-label="Wiki documentation">📖</a>{/if}{@render dokuwikiBadge(item)}</div>
					{#if !commitState.isHistorical}
					<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startItemDrag(e, sibIdx, parentKey)}>☰</button>
					<RowMenu items={[
						{ label: 'ℹ️ Info', action: () => infoItem = item },
						{ label: item.pinned ? '📍 Unpin' : '📍 Pin', action: () => { if (canEditList) updateItem(item.id, { pinned: !item.pinned }); } },
						{ label: '📌 Unheading', action: () => { if (canEditList) updateItem(item.id, { heading: false }); } },
						{ label: '🔗 Tag as Link', action: () => copyRefToClipboard(item.id) },
						{ label: '📖 Wiki Page', href: `#wiki:${encodeURI(slugifyWikiPage((splitWithTags(item.name).find(p => p.type === 'wiki-ref')?.value) || `item:${item.id}`))}`, action: () => {
							const wikiPart = splitWithTags(item.name).find(p => p.type === 'wiki-ref');
							openWikiPage(wikiPart ? wikiPart.value : `item:${item.id}`);
						} },
						...(itemLinks.length > 0 ? [{ label: itemLinks.length === 1 ? '🔗 Copy Link' : '🔗 Copy Links', action: () => itemLinks.length === 1 ? copyItemLinks(itemLinks) : (copyLinksItemId = item.id) }] : []),
						...getReparentMenuItem(item.id),
						{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete "${tName(item.name)}"?`, () => deleteItemCascade(item.id)) }
					]} />
					{/if}
				{:else if item.note}
					<!-- Note: no checkbox, normal text -->
					{#if selectionMode}
						{@render checkControl(item)}
					{:else}
						<span class="note-icon">📝</span>
					{/if}
					{@render nearbyReturnLink(item)}
					<div role="button" tabindex="0" onkeydown={activateItemName}
						class="item-name note-name"
						class:note-complete={completedNoteIds.has(item.id)}
						class:fullscreen-note={item.fullScreen}
						class:editing={editingId === item.id}
						onclick={() => {
							if (selectionMode) {
								toggleSelectionItem(item.id);
							} else if (item.fullScreen || commitState.isHistorical) {
								fullScreenNoteId = item.id;
							} else {
								startEditName(item);
							}
						}}
						onpointerdown={(e) => { if (!selectionMode) onPointerDown(e, item.id); }}
						onpointermove={cancelLongPress}
						onpointerup={cancelLongPress}
						onpointercancel={cancelLongPress}
					><span class="item-name-text" class:fullscreen-clamp={item.fullScreen && !hasWrappedIncludes}>{#each linkParts as part}{#if part.type === 'url'}<a class="item-url" href={part.value} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{part.value}</a>{:else if part.type === 'tag'}<span class="tag-pill" role="button" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); onTagClick?.(part.value.slice(1)); }}>{part.value}</span>{:else if part.type === 'item-ref' || part.type === 'list-ref' || part.type === 'folder-ref' || part.type === 'wiki-ref'}<a href={getRefHref(part.type, part.value)} class="ref-pill" class:wiki-pill={part.type === 'wiki-ref'} onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); cancelLongPress(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigateToRef(part.type, part.value); }}>{resolveRefName(part.type, part.value)}</a>{:else if part.type === 'bills'}<span class="include-pill"><a class="ref-pill" class:iconified={part.icon} aria-label={`Bills: ${billSections[part.value]}`} title={`Bills: ${billSections[part.value]}`} href={simpleTodoPageUrl('bills', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">💰</span>{:else}Bills: {billSections[part.value]}{/if}</a><button type="button" class="include-refresh" class:spinning={refreshingIncludes[`bills-${item.id}`]} aria-label="Refresh bills" title="Refresh bills" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onkeydown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); void triggerRefreshInclude(`bills-${item.id}`, billIncludes[item.id]?.refresh); }}>↻</button></span>{#if part.wrap}{' '}{@render wrappedBills(item.id, part.value)}{/if}{:else if part.type === 'calendar'}<span class="include-pill"><a class="ref-pill" class:iconified={part.icon} aria-label={`Calendar: ${calendarSections[part.value]}`} title={`Calendar: ${calendarSections[part.value]}`} href={simpleTodoPageUrl('calendar', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">📅</span>{:else}Calendar: {calendarSections[part.value]}{/if}</a><button type="button" class="include-refresh" class:spinning={refreshingIncludes[`calendar-${item.id}`]} aria-label="Refresh calendar" title="Refresh calendar" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onkeydown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); void triggerRefreshInclude(`calendar-${item.id}`, calendarIncludes[item.id]?.refresh); }}>↻</button></span>{#if part.wrap}{' '}{@render wrappedCalendar(item.id, part.value)}{/if}{:else}{part.value}{/if}{/each}{#if existingWikiPages.has('item:' + item.id)}<a href={`#wiki:item:${encodeURIComponent(item.id)}`} class="item-wiki-badge" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); cancelLongPress(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openWikiPage('item:' + item.id); }} title="Open dedicated wiki page" aria-label="Wiki documentation">📖</a>{/if}{@render dokuwikiBadge(item)}</span></div>
					{#if !commitState.isHistorical}
					<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startItemDrag(e, sibIdx, parentKey)}>☰</button>
					<RowMenu items={[
						getInfoPinMenuItem(item),
						{ label: item.fullScreen ? '📉 Not FS' : '📝 Full Screen', action: () => {
							if (!canEditList) return;
							if (item.fullScreen) {
								updateItem(item.id, { fullScreen: false });
							} else {
								updateItem(item.id, { fullScreen: true });
								fullScreenNoteId = item.id;
							}
						}},
						...(canAddChildren ? [{ label: '↳ Parent here', action: () => setParentHere(item) }] : []),
						getCopyMenuItem(item),
						{ label: '📖 Wiki Page', href: `#wiki:${encodeURI(slugifyWikiPage((splitWithTags(item.name).find(p => p.type === 'wiki-ref')?.value) || `item:${item.id}`))}`, action: () => {
							const wikiPart = splitWithTags(item.name).find(p => p.type === 'wiki-ref');
							openWikiPage(wikiPart ? wikiPart.value : `item:${item.id}`);
						} },
						...(canAddChildren ? [
							{ label: '➕ Add Subtask', action: () => { newItemParentId = item.id; newItemIsNote = false; focusInput(); } },
							{ label: '📝 Add Subnote', action: () => { newItemParentId = item.id; newItemIsNote = true; focusInput(); } }
						] : []),
						...(itemLinks.length > 0 ? [{ label: itemLinks.length === 1 ? '🔗 Copy Link' : '🔗 Copy Links', action: () => itemLinks.length === 1 ? copyItemLinks(itemLinks) : (copyLinksItemId = item.id) }] : []),
						...getReparentMenuItem(item.id),
						{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete "${tName(item.name)}"?`, () => deleteItemCascade(item.id)) }
					]} />
					{/if}
				{:else if isPriced}
					<!-- Priced: name wraps top line, controls on bottom line -->
					<div class="priced-top">
						{@render checkControl(item)}
						{@render nearbyReturnLink(item)}
						<div role="button" tabindex="0" onkeydown={activateItemName}
							class="item-name"
							class:strikethrough={isDone(item)}
							class:editing={editingId === item.id}
							class:fullscreen-note={item.fullScreen}
							onclick={() => selectionMode ? toggleSelectionItem(item.id) : startEditName(item)}
							onpointerdown={(e) => { if (!selectionMode) onPointerDown(e, item.id); }}
							onpointermove={cancelLongPress}
							onpointerup={cancelLongPress}
							onpointercancel={cancelLongPress}
						><span class="item-name-text" class:fullscreen-clamp={item.fullScreen && !hasWrappedIncludes}>{#each linkParts as part}{#if part.type === 'url'}<a class="item-url" href={part.value} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{part.value}</a>{:else if part.type === 'tag'}<span class="tag-pill" role="button" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); onTagClick?.(part.value.slice(1)); }}>{part.value}</span>{:else if part.type === 'item-ref' || part.type === 'list-ref' || part.type === 'folder-ref' || part.type === 'wiki-ref'}<a href={getRefHref(part.type, part.value)} class="ref-pill" class:wiki-pill={part.type === 'wiki-ref'} onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); cancelLongPress(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigateToRef(part.type, part.value); }}>{resolveRefName(part.type, part.value)}</a>{:else if part.type === 'bills'}<span class="include-pill"><a class="ref-pill" class:iconified={part.icon} aria-label={`Bills: ${billSections[part.value]}`} title={`Bills: ${billSections[part.value]}`} href={simpleTodoPageUrl('bills', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">💰</span>{:else}Bills: {billSections[part.value]}{/if}</a><button type="button" class="include-refresh" class:spinning={refreshingIncludes[`bills-${item.id}`]} aria-label="Refresh bills" title="Refresh bills" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onkeydown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); void triggerRefreshInclude(`bills-${item.id}`, billIncludes[item.id]?.refresh); }}>↻</button></span>{#if part.wrap}{' '}{@render wrappedBills(item.id, part.value)}{/if}{:else if part.type === 'calendar'}<span class="include-pill"><a class="ref-pill" class:iconified={part.icon} aria-label={`Calendar: ${calendarSections[part.value]}`} title={`Calendar: ${calendarSections[part.value]}`} href={simpleTodoPageUrl('calendar', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">📅</span>{:else}Calendar: {calendarSections[part.value]}{/if}</a><button type="button" class="include-refresh" class:spinning={refreshingIncludes[`calendar-${item.id}`]} aria-label="Refresh calendar" title="Refresh calendar" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onkeydown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); void triggerRefreshInclude(`calendar-${item.id}`, calendarIncludes[item.id]?.refresh); }}>↻</button></span>{#if part.wrap}{' '}{@render wrappedCalendar(item.id, part.value)}{/if}{:else}{part.value}{/if}{/each}{#if existingWikiPages.has('item:' + item.id)}<a href={`#wiki:item:${encodeURIComponent(item.id)}`} class="item-wiki-badge" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); cancelLongPress(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openWikiPage('item:' + item.id); }} title="Open dedicated wiki page" aria-label="Wiki documentation">📖</a>{/if}{@render dokuwikiBadge(item)}</span></div>
					</div>
					<div class="priced-bottom">
						<button
							class="price-btn"
							class:editing={pricingItemId === item.id}
							disabled={!canEditList || selectionMode}
							onclick={() => { if (!selectionMode) { pricingItemId === item.id ? commitPrice() : startEditPrice(item); } }}
						>{pricingItemId === item.id ? (priceBuffer || '0') : formatPrice(item.price)}</button>
						<button
							class="qty-btn"
							class:editing={qtyItemId === item.id}
							disabled={!canEditList || selectionMode}
							onclick={() => { if (!selectionMode) { qtyItemId === item.id ? commitQty() : startEditQty(item); } }}
							title="Quantity"
						>×{qtyItemId === item.id ? (qtyBuffer || '1') : (item.qty ?? 1)}</button>
						{#if !commitState.isHistorical}
						<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startItemDrag(e, sibIdx, parentKey)}>☰</button>
						<RowMenu items={[
							getInfoPinMenuItem(item),
							...(canAddChildren ? [{ label: '↳ Parent here', action: () => setParentHere(item) }] : []),
							getCopyMenuItem(item),
							{ label: '📖 Wiki Page', href: `#wiki:${encodeURI(slugifyWikiPage((splitWithTags(item.name).find(p => p.type === 'wiki-ref')?.value) || `item:${item.id}`))}`, action: () => {
								const wikiPart = splitWithTags(item.name).find(p => p.type === 'wiki-ref');
								openWikiPage(wikiPart ? wikiPart.value : `item:${item.id}`);
							} },
							...(canAddChildren ? [
								{ label: '➕ Add Subtask', action: () => { newItemParentId = item.id; newItemIsNote = false; focusInput(); } },
								{ label: '📝 Add Subnote', action: () => { newItemParentId = item.id; newItemIsNote = true; focusInput(); } }
							] : []),
							...(level === 0 ? [{ label: '📌 Make Heading', action: () => makeHeading(item) }] : []),
							...(itemLinks.length > 0 ? [{ label: itemLinks.length === 1 ? '🔗 Copy Link' : '🔗 Copy Links', action: () => itemLinks.length === 1 ? copyItemLinks(itemLinks) : (copyLinksItemId = item.id) }] : []),
							...getReparentMenuItem(item.id),
							{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete "${tName(item.name)}"?`, () => deleteItemCascade(item.id)) }
						]} />
						{/if}
					</div>
				{:else}
					<!-- Plain: single row -->
					{@render checkControl(item)}
					{@render nearbyReturnLink(item)}
					<div role="button" tabindex="0" onkeydown={activateItemName}
						class="item-name"
						class:strikethrough={isDone(item)}
						class:editing={editingId === item.id}
						class:fullscreen-note={item.fullScreen}
						onclick={() => selectionMode ? toggleSelectionItem(item.id) : startEditName(item)}
						onpointerdown={(e) => { if (!selectionMode) onPointerDown(e, item.id); }}
						onpointermove={cancelLongPress}
						onpointerup={cancelLongPress}
						onpointercancel={cancelLongPress}
					><span class="item-name-text" class:fullscreen-clamp={item.fullScreen && !hasWrappedIncludes}>{#each linkParts as part}{#if part.type === 'url'}<a class="item-url" href={part.value} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{part.value}</a>{:else if part.type === 'tag'}<span class="tag-pill" role="button" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); onTagClick?.(part.value.slice(1)); }}>{part.value}</span>{:else if part.type === 'item-ref' || part.type === 'list-ref' || part.type === 'folder-ref' || part.type === 'wiki-ref'}<a href={getRefHref(part.type, part.value)} class="ref-pill" class:wiki-pill={part.type === 'wiki-ref'} onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); cancelLongPress(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigateToRef(part.type, part.value); }}>{resolveRefName(part.type, part.value)}</a>{:else if part.type === 'bills'}<span class="include-pill"><a class="ref-pill" class:iconified={part.icon} aria-label={`Bills: ${billSections[part.value]}`} title={`Bills: ${billSections[part.value]}`} href={simpleTodoPageUrl('bills', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">💰</span>{:else}Bills: {billSections[part.value]}{/if}</a><button type="button" class="include-refresh" class:spinning={refreshingIncludes[`bills-${item.id}`]} aria-label="Refresh bills" title="Refresh bills" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onkeydown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); void triggerRefreshInclude(`bills-${item.id}`, billIncludes[item.id]?.refresh); }}>↻</button></span>{#if part.wrap}{' '}{@render wrappedBills(item.id, part.value)}{/if}{:else if part.type === 'calendar'}<span class="include-pill"><a class="ref-pill" class:iconified={part.icon} aria-label={`Calendar: ${calendarSections[part.value]}`} title={`Calendar: ${calendarSections[part.value]}`} href={simpleTodoPageUrl('calendar', base)} target="_blank" rel="noopener noreferrer" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => e.stopPropagation()}>{#if part.icon}<span aria-hidden="true">📅</span>{:else}Calendar: {calendarSections[part.value]}{/if}</a><button type="button" class="include-refresh" class:spinning={refreshingIncludes[`calendar-${item.id}`]} aria-label="Refresh calendar" title="Refresh calendar" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onkeydown={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); void triggerRefreshInclude(`calendar-${item.id}`, calendarIncludes[item.id]?.refresh); }}>↻</button></span>{#if part.wrap}{' '}{@render wrappedCalendar(item.id, part.value)}{/if}{:else}{part.value}{/if}{/each}{#if existingWikiPages.has('item:' + item.id)}<a href={`#wiki:item:${encodeURIComponent(item.id)}`} class="item-wiki-badge" onpointerdown={(e) => { e.stopPropagation(); cancelLongPress(); }} onclick={(e) => { e.stopPropagation(); cancelLongPress(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openWikiPage('item:' + item.id); }} title="Open dedicated wiki page" aria-label="Wiki documentation">📖</a>{/if}{@render dokuwikiBadge(item)}</span></div>
					{#if !commitState.isHistorical}
					<button class="drag-handle" aria-label="Drag to reorder" onpointerdown={(e) => startItemDrag(e, sibIdx, parentKey)}>☰</button>
					<RowMenu items={[
						getInfoPinMenuItem(item),
						...(canAddChildren ? [{ label: '↳ Parent here', action: () => setParentHere(item) }] : []),
						getCopyMenuItem(item),
						{ label: '📖 Wiki Page', href: `#wiki:${encodeURI(slugifyWikiPage((splitWithTags(item.name).find(p => p.type === 'wiki-ref')?.value) || `item:${item.id}`))}`, action: () => {
							const wikiPart = splitWithTags(item.name).find(p => p.type === 'wiki-ref');
							openWikiPage(wikiPart ? wikiPart.value : `item:${item.id}`);
						} },
						...(canAddChildren ? [
							{ label: '➕ Add Subtask', action: () => { newItemParentId = item.id; newItemIsNote = false; focusInput(); } },
							{ label: '📝 Add Subnote', action: () => { newItemParentId = item.id; newItemIsNote = true; focusInput(); } }
						] : []),
						...(level === 0 ? [{ label: '📌 Make Heading', action: () => makeHeading(item) }] : []),
						...(itemLinks.length > 0 ? [{ label: itemLinks.length === 1 ? '🔗 Copy Link' : '🔗 Copy Links', action: () => itemLinks.length === 1 ? copyItemLinks(itemLinks) : (copyLinksItemId = item.id) }] : []),
						...getReparentMenuItem(item.id),
						{ label: '🗑 Delete', danger: true, action: () => askDelete(`Delete "${tName(item.name)}"?`, () => deleteItemCascade(item.id)) }
					]} />
					{/if}
				{/if}
				{#if journalMode && item.createdAt && !item.heading}
					<div class="journal-date">{formatJournalDate(item.createdAt)}</div>
				{/if}
			</div>
			{#if includedBillSections.length || includedCalendarSections.length}
				<div class="item-bills" class:item-done={isDone(item) || completedNoteIds.has(item.id)} hidden={!displayedBillSections.length && !displayedCalendarSections.length} use:alignIncludes>
					{#if includedBillSections.length}<BillsInclude bind:this={billIncludes[item.id]} sections={includedBillSections} displaySections={displayedBillSections} {onTagClick} />{/if}
					{#if includedCalendarSections.length}<CalendarInclude bind:this={calendarIncludes[item.id]} sections={includedCalendarSections} displaySections={displayedCalendarSections} {onTagClick} />{/if}
				</div>
			{/if}
			{/if}
		{/each}
	</div>

	<!-- Floating + / ✕ button: add item when idle; cancel when typing -->
	<!-- Position depends on handedness: left-handed = right side, right-handed = left side -->
	{#if !commitState.isHistorical && ((!pricingItemId && !qtyItemId) || !isPriced)}
		{#if universalValue.trim()}
			<!-- Cancel: discard typed text / revert edit -->
			<button
				class="fab fab-cancel"
				class:fab-right={settings.handedness !== 'right'}
				class:fab-left={settings.handedness === 'right'}
				aria-label="Cancel"
				onpointerdown={(e) => {
					e.preventDefault();
					cancelEdit();
				}}
			>✕</button>
		{:else}
			<!-- Start adding -->
			<button
				class="fab"
				class:fab-right={settings.handedness !== 'right'}
				class:fab-left={settings.handedness === 'right'}
				aria-label="Add item"
				onpointerdown={(e) => { e.preventDefault(); newItemParentId = null; resetAddMode(); cancelEdit(); focusInput(); }}
			>＋</button>
		{/if}
	{/if}

	<!-- Floating green confirm button: opposite side to +/✕ button -->
	{#if !commitState.isHistorical && universalValue.trim()}
		<button
			class="fab fab-confirm"
			class:fab-left={settings.handedness !== 'right'}
			class:fab-right={settings.handedness === 'right'}
			aria-label="Confirm"
			onpointerdown={(e) => {
				e.preventDefault();
				inputMode === 'edit' ? submitEditName() : addItem();
			}}
		>✓</button>
	{/if}

	<!-- Numeric keypad -->
	{#if !commitState.isHistorical && isPriced && (pricingItemId || qtyItemId)}
		<div class="keypad-area">
			<div class="keypad-header">
				{#if qtyItemId}
					<span>Entering quantity: <strong>{qtyBuffer || '1'}</strong></span>
					<button onclick={commitQty}>Done</button>
				{:else}
					<span>Entering price: <strong>{priceBuffer || '0'}</strong></span>
					<button onclick={commitPrice}>Done</button>
				{/if}
			</div>
			<NumericKeypad onKey={handleKeypadInput} />
		</div>
	{/if}

	<!-- Confirmation dialog -->
	{#if confirmAction && !commitState.isHistorical}
		<ConfirmDialog
			message={confirmMsg}
			confirmLabel={confirmLabel}
			onConfirm={() => { confirmAction?.(); confirmAction = null; }}
			onCancel={() => (confirmAction = null)}
		/>
	{/if}

	<!-- Info dialog -->
	{#if fullScreenNoteItem}
		{@const note = fullScreenNoteItem}
		{#key note.id + ':' + (commitState.commitId ?? 'live')}
			<FullScreenEditor
				itemId={note.id}
				initialContent={note.name}
				readOnly={commitState.isHistorical}
				onSave={(newContent) => {
					if (canEditList && note.listId === listId && fullScreenNoteId === note.id && items.some((item) => item.id === note.id)) {
						updateItem(note.id, { name: newContent });
					}
				}}
				onClose={() => fullScreenNoteId = null}
			/>
		{/key}
	{/if}

	{#if infoItem}
		{@const it = infoItem}
		<InfoDialog
			title={it.name}
			entityId={it.id}
			rows={[
				{ label: 'Type', value: it.heading ? 'Heading' : it.note ? 'Note' : 'Task' },
				{ label: 'Created', value: fmtDate(it.createdAt) },
				{ label: 'Modified', value: fmtDate(it.updatedAt) }
			]}
			onClose={() => infoItem = null}
		/>
	{/if}

	<!-- Copy-link dialog -->
	{#if copyLinksItem}
		{@const cl = copyLinksItem}
		<CopyLinkDialog
			links={parseNameParts(cl.name).filter(p => p.type === 'url').map(p => p.value)}
			onClose={() => copyLinksItemId = null}
		/>
	{/if}

	{#if showHeaderMenu}
		<!-- Render header menu absolute to the screen so it's not clipped by header overflow -->
		<div class="header-menu" role="menu" style={menuStyle}>
			{#if showCopySubmenu}
				<button role="menuitem" onclick={() => showCopySubmenu = false}>← Back</button>
				<button role="menuitem" onclick={() => { showHeaderMenu = false; copyAsTSV(); }}>📋 Copy as spreadsheet</button>
				<button role="menuitem" onclick={() => { showHeaderMenu = false; copyAsJournal(); }}>📓 Copy as journal</button>
			{:else}
				{#if !commitState.isHistorical}
					{#if selectionMode && selectedIds.size > 0}
						<button role="menuitem" disabled={!canEditList || !canMoveSelection({ listId, parentId: null, listFolderId: viewFolderId })} onclick={() => { showHeaderMenu = false; reparentSelectedTo(null); }}>↳ Move selected to root</button>
					{:else}
						<button role="menuitem" onclick={enterSelectionMode}>☑ Select items</button>
					{/if}
				{/if}
				<button role="menuitem" onclick={() => { showHeaderMenu = false; exportToClipboard(); }}>📤 Export to clipboard (JSON)</button>
				{#if !commitState.isHistorical}
					<button role="menuitem" disabled={isPasting || !canEditList} onclick={() => { showHeaderMenu = false; importFromClipboard(); }}>{isPasting ? '📥 Reading clipboard…' : '📥 Import from clipboard'}</button>
					<button role="menuitem" disabled={isPasting || !canEditList} onclick={() => { showHeaderMenu = false; importFromClipboard('tasks'); }}>☑ Import as tasks</button>
				{/if}
				<button role="menuitem" aria-haspopup="menu" onclick={() => showCopySubmenu = true}>📋 Copy as… ›</button>
				<a role="menuitem" class="header-menu-link" href={`#wiki:list:${encodeURI(listId)}`} onclick={(e) => { showHeaderMenu = false; if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openWikiPage('list:' + listId); }}>📖 List Wiki Page</a>
				<button role="menuitem" disabled={!canEditList} onclick={() => { showHeaderMenu = false; toggleJournalMode(); }}>{journalMode ? '🗓 Hide dates (journal mode)' : '🗓 Show dates (journal mode)'}</button>
				{#if !commitState.isHistorical}
					<button role="menuitem" onclick={() => { showHeaderMenu = false; toggleType(); }}>{isPriced ? '📋 Switch to plain list' : '💰 Switch to priced list'}</button>
					<button role="menuitem" onclick={() => { if (!commitState.isHistorical) { showHeaderMenu = false; showUndoConfirm = true; } }}>↩️ Undo last action</button>
				{/if}
			{/if}
		</div>
	{/if}
</div>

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

{#if showWikiModal}
	<WikiModal
		initialPageId={wikiInitialPage}
		onClose={() => (showWikiModal = false)}
		onNavigateToList={(targetListId) => {
			showWikiModal = false;
			if (targetListId !== listId) onOpenList(targetListId);
		}}
		onNavigateToItem={(itemId, targetListId) => {
			showWikiModal = false;
			const target = allItemsById.get(itemId);
			const targetList = target?.listId || targetListId;
			if (targetList && targetList !== listId) {
				onOpenList(targetList);
			} else if (target) {
				highlightItemId = target.id;
			}
		}}
		onNavigateToFolder={(folderId) => {
			showWikiModal = false;
			onNavigateTo?.(folderId);
		}}
	/>
{/if}

{#if showRolloverModal && !commitState.isHistorical}
	<div class="modal-backdrop" onclick={(e) => { if (e.target === e.currentTarget && !showRolloverItemSelectModal) showRolloverModal = false; }}>
		<div class="modal rollover-modal">
			<h2>Move to Next List</h2>
			
			<div class="rollover-field">
				<label for="rollover-name-input">Destination list</label>
				<input
					id="rollover-name-input"
					use:autoSelectInput
					bind:value={rolloverTargetName}
					placeholder="Destination list name"
					onkeydown={(e) => { if (e.key === 'Enter') submitRollover(); else if (e.key === 'Escape') showRolloverModal = false; }}
				/>
			</div>

			<div class="date-shortcuts">
				<span class="date-shortcuts-label">Date:</span>
				{#each [1, 2, 3, 7] as offset}
					<button
						type="button"
						class:active={!showRolloverCustomPicker && rolloverOffset === offset}
						onclick={() => selectRolloverOffset(offset)}
					>+{offset} {offset === 1 ? 'day' : 'days'}</button>
				{/each}
				<button
					type="button"
					class:active={showRolloverCustomPicker}
					onclick={() => {
						showRolloverCustomPicker = !showRolloverCustomPicker;
						if (showRolloverCustomPicker) {
							rolloverOffset = -1;
						} else {
							selectRolloverOffset(1);
						}
					}}
					title="Pick a custom date"
				>📅</button>
			</div>

			{#if showRolloverCustomPicker}
				<input
					type="date"
					bind:value={rolloverCustomDate}
					onchange={onRolloverCustomDateChange}
					class="rollover-date-input"
				/>
			{/if}

			<div class="rollover-scope-row">
				<span class="date-shortcuts-label">Items:</span>
				<button
					type="button"
					class="scope-chip icon-scope-chip"
					class:active={rolloverScope === 'incomplete'}
					onclick={selectRolloverIncompleteScope}
					title="Incomplete ({incompleteItemCount} {incompleteItemCount === 1 ? 'item' : 'items'})"
					aria-label="Incomplete ({incompleteItemCount} items)"
				><span aria-hidden="true">☐</span></button>
				<button
					type="button"
					class="scope-chip icon-scope-chip"
					class:active={rolloverScope === 'selected'}
					onclick={selectRolloverCustomScope}
					title="Selected ({rolloverSelectedIds.size} {rolloverSelectedIds.size === 1 ? 'item' : 'items'}) — click to customize"
					aria-label="Selected ({rolloverSelectedIds.size} items)"
				><span aria-hidden="true">◇</span></button>
				<button
					type="button"
					class="scope-chip icon-scope-chip"
					class:active={rolloverScope === 'all'}
					onclick={selectRolloverAllScope}
					title="All ({items.length} {items.length === 1 ? 'item' : 'items'})"
					aria-label="All ({items.length} items)"
				><span aria-hidden="true">☰</span></button>
				<span class="scope-active-summary">
					{#if rolloverScope === 'incomplete'}
						Incomplete ({incompleteItemCount})
					{:else if rolloverScope === 'selected'}
						Selected ({rolloverSelectedIds.size})
					{:else}
						All ({items.length})
					{/if}
				</span>
			</div>

			<div
				class="rollover-status"
				class:is-existing={Boolean(rolloverDestinationList && rolloverDestinationList.id !== listId)}
				class:is-invalid={!rolloverTargetName.trim() || rolloverDestinationList?.id === listId}
			>
				{#if !rolloverTargetName.trim()}
					<span>Please enter a destination list name.</span>
				{:else if rolloverDestinationList?.id === listId}
					<span>⚠️ Cannot move items into the current list.</span>
				{:else if rolloverDestinationList}
					<span>✓ Will move into existing list: <strong>{rolloverDestinationList.name}</strong></span>
				{:else}
					<span>✨ Will create new list <strong>"{rolloverTargetName.trim()}"</strong> in this folder and move items into it.</span>
				{/if}
			</div>

			<div class="modal-actions">
				<button
					type="button"
					class="confirm-btn"
					onclick={submitRollover}
					disabled={!canEditList || !rolloverTargetName.trim() || rolloverDestinationList?.id === listId || itemsToRolloverCount === 0}
				>
					{rolloverDestinationList ? `Move ${itemsToRolloverCount} item${itemsToRolloverCount === 1 ? '' : 's'}` : `Create & move ${itemsToRolloverCount} item${itemsToRolloverCount === 1 ? '' : 's'}`}
				</button>
				<button type="button" class="cancel-btn" onclick={() => showRolloverModal = false}>Cancel</button>
			</div>
		</div>
	</div>

	{#if showRolloverItemSelectModal}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			class="modal-backdrop select-items-backdrop"
			role="presentation"
			onclick={(e) => { if (e.target === e.currentTarget) cancelRolloverItemSelection(); }}
			onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); cancelRolloverItemSelection(); } }}
		>
			<div class="modal rollover-select-modal" role="dialog" aria-modal="true" aria-labelledby="rollover-select-title">
				<div class="rollover-select-header">
					<div class="rollover-select-title-group">
						<h3 id="rollover-select-title">Select items to move</h3>
						<span class="rollover-select-count">{rolloverSelectedIds.size} of {items.length} selected</span>
					</div>
					<div class="rollover-select-actions">
						<button
							type="button"
							class="icon-action-btn"
							title="Deselect all (None)"
							aria-label="Deselect all (None)"
							onclick={deselectAllRolloverItems}
						><span aria-hidden="true">⊘</span></button>
						<button
							type="button"
							class="icon-action-btn"
							title="Select incomplete items"
							aria-label="Select incomplete items"
							onclick={selectIncompleteRolloverItems}
						><span aria-hidden="true">☐</span></button>
						<button
							type="button"
							class="icon-action-btn"
							title="Select all items"
							aria-label="Select all items"
							onclick={selectAllRolloverItems}
						><span aria-hidden="true">☑</span></button>
						<button
							type="button"
							class="icon-action-btn ok-icon-btn"
							title="OK"
							aria-label="OK"
							onclick={confirmRolloverItemSelection}
						><span aria-hidden="true">✓</span></button>
					</div>
				</div>

				<div class="rollover-items-scroll">
					{#if treeItems.length === 0}
						<p class="rollover-no-items">No items in this list.</p>
					{:else}
						{#each treeItems as { item, level } (item.id)}
							{@const selected = rolloverSelectedIds.has(item.id)}
							{@const actuallyDone = isDone(item)}
							{@const defaultItem = isFolderDefaultItem(item)}
							{@const done = actuallyDone || Boolean(item.note) || defaultItem}
							<label
								class="rollover-item-row"
								class:is-done={done}
								class:is-actually-done={actuallyDone}
								class:is-note={item.note}
								class:is-default-item={defaultItem}
								class:is-heading={item.heading}
								class:is-selected={selected}
								style={level > 0 ? `padding-left: calc(0.75rem + ${level} * 1.25rem);` : undefined}
							>
								<input
									type="checkbox"
									checked={selected}
									onchange={() => toggleRolloverItem(item.id)}
									class="rollover-item-cb"
								/>
								<span class="rollover-item-label">
									{#if item.heading}
										<strong>{item.name}</strong>
									{:else if item.note}
										<span class="rollover-note-prefix">↳</span> {item.name}
									{:else}
										{item.name}
									{/if}
								</span>
							</label>
						{/each}
					{/if}
				</div>

				<div class="modal-actions">
					<button
						type="button"
						class="confirm-btn"
						onclick={confirmRolloverItemSelection}
					>
						✓ OK ({rolloverSelectedIds.size} selected)
					</button>
					<button
						type="button"
						class="cancel-btn"
						onclick={cancelRolloverItemSelection}
					>Cancel</button>
				</div>
			</div>
		</div>
	{/if}
{/if}

{#if rolloverToast}
	<div class="rollover-toast" role="status" aria-live="polite">
		<span class="toast-msg">{rolloverToast.message}</span>
		<button
			type="button"
			class="toast-action-btn"
			onclick={() => {
				const id = rolloverToast?.listId;
				rolloverToast = null;
				if (id) onOpenList(id);
			}}
		>Open list →</button>
		<button
			type="button"
			class="toast-close-btn"
			onclick={() => rolloverToast = null}
			aria-label="Dismiss notification"
		>✕</button>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.4);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 100;
		padding: 1rem;
	}
	.modal {
		background: var(--bg);
		border-radius: 16px;
		padding: 1.5rem;
		width: 100%;
		max-width: 360px;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.3);
	}
	.modal h2 {
		margin: 0;
		font-size: 1.15rem;
		font-weight: 700;
	}
	.rollover-field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.rollover-field label {
		font-size: 0.8rem;
		color: var(--text2);
		font-weight: 600;
	}
	.rollover-field input, .rollover-date-input {
		padding: 0.65rem 0.85rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		font-size: 0.95rem;
		background: var(--bg2);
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
		font-weight: 600;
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
	.rollover-scope-row {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex-wrap: nowrap;
	}
	.scope-chip {
		padding: 0.3rem 0.55rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg2);
		color: var(--text);
		font-size: 0.8rem;
		cursor: pointer;
		line-height: 1.3;
	}
	.scope-chip.icon-scope-chip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 2.1rem;
		height: 2.1rem;
		padding: 0;
		font-size: 1.05rem;
		line-height: 1;
	}
	.scope-chip.active {
		background: var(--accent);
		color: #fff;
		border-color: var(--accent);
	}
	.scope-active-summary {
		font-size: 0.82rem;
		color: var(--text2);
		margin-left: 0.2rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.rollover-status {
		font-size: 0.82rem;
		padding: 0.6rem 0.75rem;
		border-radius: 8px;
		background: var(--bg2);
		color: var(--text2);
		border: 1px solid var(--border);
		line-height: 1.35;
	}
	.rollover-status.is-existing {
		border-color: #10b981;
		color: #10b981;
	}
	.rollover-status.is-invalid {
		border-color: #ef4444;
		color: #ef4444;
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
	.modal-actions button.confirm-btn {
		background: var(--accent);
		color: #fff;
	}
	.modal-actions button.confirm-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.modal-actions button.cancel-btn {
		background: var(--bg3);
		color: var(--text);
	}
	.select-items-backdrop {
		z-index: 110;
	}
	.rollover-select-modal {
		max-width: 440px;
		max-height: 85vh;
	}
	.rollover-select-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.rollover-select-title-group h3 {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 700;
	}
	.rollover-select-count {
		font-size: 0.8rem;
		color: var(--text2);
	}
	.rollover-select-actions {
		display: flex;
		gap: 0.35rem;
		align-items: center;
	}
	.icon-action-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2.1rem;
		height: 2.1rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg2);
		color: var(--text);
		font-size: 1.05rem;
		cursor: pointer;
		line-height: 1;
		transition: background 0.15s, border-color 0.15s;
	}
	.icon-action-btn:hover {
		background: var(--border);
	}
	.icon-action-btn.ok-icon-btn {
		background: var(--accent);
		color: #fff;
		border-color: var(--accent);
		font-weight: 700;
	}
	.rollover-items-scroll {
		max-height: 50vh;
		overflow-y: auto;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg2);
		padding: 0.25rem 0;
		display: flex;
		flex-direction: column;
	}
	.rollover-item-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.45rem 0.75rem;
		cursor: pointer;
		user-select: none;
		border-bottom: 1px solid var(--border);
		font-size: 0.9rem;
		line-height: 1.3;
	}
	.rollover-item-row:last-child {
		border-bottom: none;
	}
	.rollover-item-row:hover {
		background: var(--bg);
	}
	.rollover-item-row.is-done {
		color: var(--text2);
	}
	.rollover-item-row.is-done:not(.is-note):not(.is-default-item) .rollover-item-label,
	.rollover-item-row.is-done.is-actually-done:not(.is-note) .rollover-item-label {
		text-decoration: line-through;
		opacity: 0.75;
	}
	.rollover-item-row.is-note,
	.rollover-item-row.is-default-item {
		color: var(--text2);
	}
	.rollover-item-row.is-heading {
		font-weight: 700;
		color: var(--accent);
	}
	.rollover-item-cb {
		cursor: pointer;
		width: 1.1rem;
		height: 1.1rem;
		accent-color: var(--accent);
		flex-shrink: 0;
		margin: 0;
	}
	.rollover-item-label {
		flex: 1;
		word-break: break-word;
	}
	.rollover-note-prefix {
		color: var(--text2);
	}
	.rollover-no-items {
		padding: 1rem;
		color: var(--text2);
		font-size: 0.85rem;
		text-align: center;
		margin: 0;
	}
	.sel-helper-btn {
		font-size: 0.8rem;
		padding: 0.25rem 0.55rem;
		font-weight: 600;
	}
	.rollover-toast {
		position: fixed;
		bottom: 1.5rem;
		left: 50%;
		transform: translateX(-50%);
		background: #1e1e2e;
		color: #fff;
		border: 1px solid var(--border, #3b3b4f);
		border-radius: 12px;
		padding: 0.65rem 1rem;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
		z-index: 1000;
		font-size: 0.9rem;
		max-width: 90vw;
	}
	.toast-msg {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.toast-action-btn {
		background: var(--accent, #6366f1);
		color: #fff;
		border: none;
		border-radius: 6px;
		padding: 0.35rem 0.65rem;
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.toast-close-btn {
		background: transparent;
		color: #aaa;
		border: none;
		cursor: pointer;
		font-size: 0.9rem;
		padding: 0.2rem;
		line-height: 1;
	}
	.toast-close-btn:hover {
		color: #fff;
	}
	.ref-pill.wiki-pill::before { content: none; }
	.dokuwiki-badge {
		background: none;
		border: none;
		cursor: pointer;
		font-size: 0.75em;
		padding: 0 0.25rem;
		vertical-align: middle;
		opacity: 0.85;
	}
	.dokuwiki-badge:hover { opacity: 1; }
	.dokuwiki-written { opacity: 0.55; }
	.item-wiki-badge {
		background: none;
		border: none;
		cursor: pointer;
		font-size: 0.85em;
		padding: 0 0.25rem;
		opacity: 0.8;
		vertical-align: middle;
		display: inline-flex;
		align-items: center;
		position: relative;
		top: -1.5px;
		text-decoration: none;
		color: inherit;
	}
	.item-wiki-badge:hover {
		opacity: 1;
		transform: scale(1.15);
	}
	.screen {
		display: flex;
		flex-direction: column;
		/* position:fixed is anchored to the visual viewport on iOS Safari,
		   so the screen automatically shrinks when the SIP keyboard opens.
		   No JS needed — the add-bar stays visible above the keyboard. */
		position: fixed;
		inset: 0;
		background: var(--bg);
	}
	.historical-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.4rem 0.75rem;
		background: #dc2626;
		color: #fff;
		font-size: 0.82rem;
		flex-shrink: 0;
	}
	.historical-banner button {
		background: transparent;
		border: 1px solid currentColor;
		border-radius: 4px;
		color: inherit;
		padding: 0.15rem 0.5rem;
		cursor: pointer;
	}
	button:disabled { cursor: default; opacity: 0.6; }
	header {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.25rem 1rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
		flex-shrink: 0;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
		flex-wrap: nowrap;
		-webkit-overflow-scrolling: touch;
	}
	header::-webkit-scrollbar { display: none; }
	.header-row1, .header-row2 { display: contents; }
	header :global(.breadcrumb) {
		flex-shrink: 0;
		min-width: max-content;
		max-width: none;
	}
	header :global(.breadcrumb ol) {
		overflow-x: visible;
	}
	header :global(.breadcrumb .home-item) {
		position: static;
		box-shadow: none;
	}
	/* ── Pinned items bar ───────────────────────────────────────────────────── */
	/* Lives inside .item-list before fav-bar — scrolls away naturally */
	.pin-bar {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 0.75rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
		overflow-x: auto;
		scrollbar-width: thin;
	}
	.pin-label { font-size: 1rem; flex-shrink: 0; }
	.pin-chip {
		display: inline-flex;
		align-items: center;
		border: 1px solid var(--accent);
		border-radius: 999px;
		overflow: hidden;
		max-width: 220px;
		white-space: nowrap;
		flex-shrink: 0;
	}
	.pin-chip-unpin {
		background: none;
		border: none;
		border-right: 1px solid var(--accent);
		border-radius: 0;
		padding: 0.2rem 0.4rem;
		font-size: 0.75rem;
		cursor: pointer;
		line-height: 1;
		opacity: 0.6;
		flex-shrink: 0;
	}
	.pin-chip-unpin:hover { opacity: 1; background: color-mix(in srgb, var(--accent) 15%, transparent); }
	.pin-chip-label {
		background: none;
		border: none;
		padding: 0.2rem 0.55rem 0.2rem 0.4rem;
		font-size: 0.82rem;
		color: var(--accent);
		cursor: pointer;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pin-chip.pin-chip-checked .pin-chip-label {
		text-decoration: line-through;
		opacity: 0.6;
	}
	.pin-chip.pin-chip-checked .pin-chip-unpin { opacity: 0.4; }
	.pin-chip.pin-chip-foreign {
		border-style: dashed;
		opacity: 0.85;
	}
	.pin-chip-list {
		font-size: 0.75em;
		opacity: 0.75;
	}
	/* ── Favourites bar ─────────────────────────────────────────────────────── */
	/* Lives inside .item-list — scrolls away naturally, no JS needed */
	.fav-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
		padding: 0.4rem 0.75rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
	}
	.list-title {
		flex: 1;
		font-weight: 600;
		font-size: 1rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.type-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: none;
		border: none;
		font-size: 1.3rem;
		color: var(--text2);
		cursor: pointer;
		padding: 0.15rem 0.2rem;
	}
	.type-btn:hover { color: var(--text); }

	.mobile-home-btn {
		display: none;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		padding: 0.15rem 0.2rem;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--accent);
		cursor: pointer;
	}
	.mobile-home-btn:hover { background: var(--bg3); }
	.mobile-home-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
	@media (max-width: 600px) {
		.mobile-home-btn {
			display: inline-flex;
		}
	}
	@media (pointer: coarse) {
		.mobile-home-btn {
			min-width: 32px;
			min-height: 36px;
		}
	}

	.list-fav-btn {
		background: none;
		border: none;
		font-size: 1.3rem;
		cursor: pointer;
		padding: 0.15rem 0.2rem;
		flex-shrink: 0;
		color: var(--text2);
	}
	.list-fav-btn.active {
		color: #facc15;
	}

	.list-done-btn {
		background: none;
		border: none;
		font-size: 1.3rem;
		cursor: pointer;
		padding: 0.15rem 0.2rem;
		flex-shrink: 0;
		color: var(--list-color, var(--text));
	}
	.header-menu-wrap {
		position: relative;
		flex-shrink: 0;
	}
	.browse-view-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		padding: 0.15rem 0.2rem;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--text2);
		cursor: pointer;
	}
	.browse-view-btn.active {
		border-color: var(--accent);
		color: var(--accent);
	}
	.browse-view-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
	.nearby-open-btn { font-size: 1.05rem; line-height: 1; text-decoration: none; }
	.header-right {
		margin-left: auto;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.nav-strip {
		display: flex;
		align-items: center;
		gap: 0.1rem;
	}
	.nav-btn {
		background: none;
		border: none;
		font-size: 1.3rem;
		line-height: 1;
		padding: 0.1rem 0.3rem;
		cursor: pointer;
		color: var(--text2);
	}
	.nav-btn:hover { color: var(--text); }
	.nav-count {
		font-size: 0.75rem;
		color: var(--text2);
		white-space: nowrap;
		min-width: 2.8rem;
		text-align: center;
	}
	.header-menu {
		position: absolute;
		top: calc(100% + 4px);
		left: 0;
		background: var(--bg2);
		border: 1px solid var(--border);
		border-radius: 8px;
		box-shadow: 0 4px 16px rgba(0,0,0,0.18);
		z-index: 200;
		min-width: 13rem;
		max-width: calc(100vw - 16px);
		overflow: hidden;
		box-sizing: border-box;
	}
	.header-menu button, .header-menu a {
		display: block;
		width: 100%;
		padding: 0.65rem 1rem;
		background: none;
		border: none;
		text-align: left;
		font-size: 0.9rem;
		color: var(--text);
		cursor: pointer;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		text-decoration: none;
		box-sizing: border-box;
	}
	.header-menu button:hover, .header-menu a:hover { background: var(--bg3); }

	.copy-toast {
		position: fixed;
		bottom: 5rem;
		left: 50%;
		transform: translateX(-50%);
		background: #22c55e;
		color: #fff;
		padding: 0.5rem 1.2rem;
		border-radius: 999px;
		font-size: 0.85rem;
		font-weight: 600;
		pointer-events: none;
		z-index: 300;
		white-space: nowrap;
	}
	.copy-toast.error { background: #ef4444; }
	.summary-bar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.35rem 0.75rem;
		background: var(--bg3);
		font-size: 0.85rem;
		flex-shrink: 0;
		overflow: hidden;
	}
	.check-counts { color: var(--text2); white-space: nowrap; }
	.parent-here-bar {
		background: color-mix(in srgb, var(--list-color, var(--accent)) 15%, var(--bg2));
		border-bottom: 2px solid var(--list-color, var(--accent));
	}
	.parent-here-label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.bulk-btn {
		padding: 0.25rem 0.6rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg2);
		color: var(--text);
		font-size: 0.8rem;
		cursor: pointer;
		white-space: nowrap;
		flex-shrink: 0;
	}
	.bulk-btn.icon-btn {
		padding: 0.2rem 0.5rem;
		font-size: 1rem;
		line-height: 1;
	}
	.bulk-btn.danger { color: #ef4444; border-color: #ef4444; }
	.bulk-btn.filter-btn { margin-left: auto; }
	.bulk-btn.filter-active { color: var(--accent); border-color: var(--accent); }
	.item-list {
		--row-pad-left: 0.25rem;
		--row-pad-right: 0.75rem;
		--row-indent: 1.5rem;
		--row-icon-width: max(1.25rem, var(--row-icon-size, 1.75rem));
		flex: 1;
		overflow-x: hidden;
		overflow-y: auto;
		-webkit-overflow-scrolling: touch;
		/* Leave room for the FAB at the bottom */
		padding-bottom: 5rem;
	}
	@media (pointer: fine) {
		.item-list {
			--row-icon-width: max(1.25rem, var(--row-icon-size, 1.45rem));
		}
	}
	.item-row {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: var(--item-spacing, 8px) var(--row-pad-right) var(--item-spacing, 8px) var(--row-pad-left);
		border-bottom: 1px solid var(--border);
		transition: background 0.15s, opacity 0.15s;
		line-height: var(--row-line-height, normal);
	}
	.folder-up {
		width: 100%;
		border-width: 0 0 1px;
		border-radius: 0;
		background: none;
		color: var(--text);
		cursor: pointer;
	}
	.folder-up:hover { background: var(--bg2); }
	.folder-up:focus-visible { outline-offset: -2px; }
	.item-row.has-bills { border-bottom: 0; padding-bottom: 0; }
	.item-bills { border-bottom: 1px solid var(--border); }
	.item-row.journal-mode {
		flex-wrap: wrap;
	}
	.journal-date {
		width: 100%;
		font-size: 0.75rem;
		color: var(--text-muted, #888);
		padding-left: calc(var(--row-icon-width) + 0.35rem);
		margin-top: -0.3rem;
		opacity: 0.7;
	}
	/* Priced rows: two-line layout on touch devices only */
	@media (pointer: coarse) {
		.item-row.priced-row {
			flex-direction: column;
			align-items: stretch;
			gap: 0;
			padding: var(--item-spacing, 0.4rem) var(--row-pad-right) var(--item-spacing, 0.4rem) var(--row-pad-left);
		}
		.item-row.priced-row.has-bills { padding-bottom: 0; }
		.priced-top {
			display: flex;
			align-items: center;
			gap: 0.35rem;
		}
		.priced-bottom {
			display: flex;
			align-items: center;
			gap: 0.4rem;
			padding-left: 0.25rem;
			justify-content: flex-end;
		}
	}
	/* On pointer:fine (desktop), priced rows fall back to the standard single-row flex */
	@media (pointer: fine) {
		.priced-top { display: contents; }
		.priced-bottom { display: contents; }
	}
	.item-row.selected { background: var(--bg3); }
	.item-row.cursored {
		background-color: var(--bg2);
		outline: 2px solid var(--accent);
		outline-offset: -2px;
		border-radius: 4px;
	}
	.item-row.drag-source { opacity: 0.4; }
	.item-row.drag-above { background: var(--bg3); box-shadow: inset 0 2px 0 var(--accent); }
	.item-row.drag-below { background: var(--bg3); box-shadow: inset 0 -2px 0 var(--accent); }
	/* Selection-mode check button */
	.check-btn.sel-check { color: var(--text2); }
	.check-btn.sel-checked { color: var(--list-color, var(--accent)); }
	/* Selected item row highlight */
	.item-row.selected,
	.item-row:has(.sel-checked) { background: color-mix(in srgb, var(--list-color, var(--accent)) 12%, var(--bg)); }
	/* Selection bar */
	.summary-bar.selection-bar {
		background: color-mix(in srgb, var(--list-color, var(--accent)) 15%, var(--bg2));
		border-bottom: 2px solid var(--list-color, var(--accent));
	}
	.sel-count { font-weight: 600; flex: 1; min-width: 0; }
	.sel-folder-move-btn:disabled { opacity: 0.5; cursor: default; }
	.sel-view-btn {
		background: var(--bg3);
		border: 1px solid var(--border);
		border-radius: 6px;
		padding: 0.2rem 0.6rem;
		font-size: 0.85rem;
		cursor: pointer;
	}
	.sel-done-btn {
		background: var(--bg);
		border: 1px solid var(--border);
		border-radius: 6px;
		padding: 0.2rem 0.6rem;
		font-size: 0.85rem;
		cursor: pointer;
		color: var(--text);
	}
	/* Selection panel */
	.selection-panel {
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
		padding: 0.5rem 0.75rem;
		flex-shrink: 0;
		max-height: 40vh;
		overflow-y: auto;
	}
	.sel-empty { color: var(--text2); font-size: 0.88rem; margin: 0; padding: 0.25rem 0; }
	.sel-move-section { padding-bottom: 0.75rem; margin-bottom: 0.5rem; border-bottom: 1px solid var(--border); }
	.sel-move-section label { display: block; margin-bottom: 0.4rem; font-size: 0.9rem; font-weight: 600; }
	.sel-move-controls { display: flex; gap: 0.5rem; }
	.sel-move-controls select {
		flex: 1;
		min-width: 0;
		padding: 0.45rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg);
		color: var(--text);
	}
	.sel-move-btn { padding: 0.45rem 0.65rem; border: 1px solid var(--accent); border-radius: 6px; background: var(--bg); color: var(--accent); cursor: pointer; }
	.sel-move-btn:disabled { opacity: 0.5; cursor: default; }
	.sel-move-hint { margin: 0.4rem 0 0; font-size: 0.82rem; color: var(--text2); }
	.sel-move-error { margin: 0.4rem 0 0; font-size: 0.85rem; color: #ef4444; }
	.sel-item-list { list-style: none; margin: 0; padding: 0; }
	.sel-item-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		font-size: 0.9rem;
	}
	.sel-item-row:last-child { border-bottom: none; }
	.sel-item-deselect {
		background: none;
		border: none;
		cursor: pointer;
		color: var(--text2);
		font-size: 0.8rem;
		flex-shrink: 0;
		padding: 0.1rem 0.3rem;
	}
	.sel-item-name { flex: 1; word-break: break-word; }
	.sel-delete-btn {
		display: block;
		margin-top: 1rem;
		width: 100%;
		padding: 0.45rem;
		background: #dc262620;
		border: 1px solid #dc2626;
		border-radius: 6px;
		color: #dc2626;
		font-size: 0.9rem;
		font-weight: 600;
		cursor: pointer;
	}
	.sel-delete-btn:hover { background: #dc262630; }
	.item-row.heading {
		background: var(--bg2);
		border-top: 1px solid var(--border);
		padding: var(--item-spacing, 4px) var(--row-pad-right) var(--item-spacing, 4px) var(--row-pad-left);
	}
	.heading-name {
		font-weight: 700;
		font-size: 1rem;
		letter-spacing: 0.02em;
		color: var(--text);
		text-transform: uppercase;
	}
	.check-btn {
		background: none;
		border: none;
		font-size: var(--row-icon-size, 1.82rem);
		cursor: pointer;
		padding: 0;
		flex-shrink: 0;
		min-width: var(--row-icon-width);
		display: flex;
		align-items: center;
		justify-content: flex-start;
		color: var(--list-color, var(--text));
	}
	@media (pointer: fine) {
		/* Mouse/trackpad users: revert to original size */
		.check-btn { font-size: var(--row-icon-size, 1.4rem); }
	}
	.chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: 3px;
		flex-shrink: 0;
		max-width: 40%;
	}
	.chip-btn {
		background: none;
		border: 1.5px solid var(--border);
		border-radius: 6px;
		font-size: 0.7rem;
		font-weight: 600;
		line-height: 1;
		cursor: pointer;
		padding: 4px 5px;
		color: var(--text2);
		min-width: 22px;
	}
	.chip-btn.chip-checked {
		background: #ef4444;
		border-color: #ef4444;
		color: #fff;
	}
	.item-name {
		flex: 1;
		background: none;
		border: none;
		text-align: left;
		font-size: 0.95rem;
		color: var(--text);
		cursor: pointer;
		padding: 0;
		min-width: 0;
		/* Allow wrapping in priced rows; plain rows also benefit from wrap */
		white-space: pre-wrap;
		word-break: break-word;
		overflow-wrap: break-word;
	}
	.item-name.strikethrough { text-decoration: line-through; color: var(--text2); }
	.item-row.cancelled .item-name { font-style: italic; opacity: 0.75; }
	.check-btn.cancelled-check { color: var(--text2); }
	.item-name.note-complete { color: var(--text2); }
	.item-name.editing { color: var(--accent); font-style: italic; }
	.item-name-text {
		display: block;
		width: 100%;
		min-width: 0;
	}
	.item-name-text.fullscreen-clamp {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-word;
		overflow-wrap: break-word;
	}
	.item-url {
		color: var(--accent);
		text-decoration: underline;
		word-break: break-all;
	}
	.tag-pill {
		display: inline-block;
		background: color-mix(in srgb, var(--list-color, var(--accent)) 18%, transparent);
		color: var(--list-color, var(--accent));
		border-radius: 999px;
		padding: 0 0.45em;
		font-size: 0.82em;
		font-weight: 600;
		white-space: nowrap;
		letter-spacing: 0.01em;
		cursor: pointer;
	}
	.ref-pill {
		display: inline-block;
		text-decoration: none;
		background: color-mix(in srgb, var(--list-color, var(--accent)) 10%, transparent);
		color: var(--list-color, var(--accent));
		border: 1px solid color-mix(in srgb, var(--list-color, var(--accent)) 40%, transparent);
		border-radius: 4px;
		padding: 0 0.45em;
		font-size: 0.82em;
		font-weight: 500;
		white-space: normal;
		overflow-wrap: break-word;
		cursor: pointer;
		font-family: inherit;
		line-height: 1.4;
		vertical-align: middle;
	}
	.ref-pill::before { content: '→\00a0'; opacity: 0.7; }
	.ref-pill.iconified::before { content: none; }
	.include-pill { display: inline-flex; align-items: center; vertical-align: middle; }
	.include-inline {
		display: block;
		margin-top: 0.15rem;
		font-size: .9rem;
	}
	.include-line {
		display: block;
		line-height: 1.4;
	}
	.include-line-muted {
		color: var(--text2);
	}
	.item-bills.item-done :global(ul) {
		color: var(--text2);
	}
	.include-bullet {
		opacity: 0.8;
	}
	.calendar-important-badge {
		display: inline-block;
		background-color: #fee2e2;
		color: #991b1b;
		font-size: 0.75rem;
		font-weight: 600;
		padding: 1px 6px;
		border-radius: 10px;
		border: 1px solid #fca5a5;
		margin-left: 4px;
		vertical-align: middle;
	}
	@media (prefers-color-scheme: dark) {
		.calendar-important-badge {
			background-color: #450a0a;
			color: #fca5a5;
			border-color: #991b1b;
		}
	}
	.include-refresh {
		border: 0;
		background: transparent;
		color: var(--text2);
		cursor: pointer;
		padding: .15rem .35rem;
		font-size: 1.2rem;
		line-height: 1;
		display: inline-block;
	}
	.include-refresh:hover {
		color: var(--text);
	}
	.include-refresh.spinning {
		animation: spin 0.6s linear infinite;
		pointer-events: none;
	}
	@keyframes spin {
		from {
			transform: rotate(0deg);
		}
		to {
			transform: rotate(360deg);
		}
	}
	/* ── Tag autocomplete dropdown ──────────────────────────────────────────── */
	.tag-autocomplete {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		padding: 0.3rem 0.75rem;
		background: var(--bg2);
		border-bottom: 1px solid var(--border);
	}
	.tag-ac-item {
		background: color-mix(in srgb, var(--list-color, var(--accent)) 15%, transparent);
		color: var(--list-color, var(--accent));
		border: 1px solid var(--list-color, var(--accent));
		border-radius: 999px;
		padding: 0.15rem 0.65rem;
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.tag-ac-item:hover { background: color-mix(in srgb, var(--list-color, var(--accent)) 28%, transparent); }
	/* ── Subnotes ────────────────────────────────────────────────────────── */
	.folder-icon {
		font-size: var(--row-icon-size, 1.1rem);
		flex-shrink: 0;
		min-width: var(--row-icon-width);
		display: flex;
		align-items: center;
		justify-content: flex-start;
	}
	.folder-up .folder-icon {
		justify-content: center;
	}
	.folder-name {
		font-weight: 600;
		cursor: pointer;
	}
	.collapse-toggle {
		flex-shrink: 0;
		width: 1rem;
		height: 1.6rem;
		margin: 0 -0.15rem 0 0;
		padding: 0;
		border: none;
		background: none;
		color: var(--text-muted, var(--text));
		font-size: 0.95rem;
		line-height: 1;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.collapse-spacer { cursor: default; }
	.note-icon {
		font-size: var(--row-icon-size, 1.1rem);
		flex-shrink: 0;
		min-width: var(--row-icon-width);
		display: flex;
		align-items: center;
		justify-content: flex-start;
	}
	.note-name, .note-name.editing {
		font-size: 1rem;
		font-style: normal;
	}
	/* ── Subtask hint bar ────────────────────────────────────────────────── */
	.subtask-hint {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.2rem 0.4rem 0;
		font-size: 0.8rem;
		color: var(--text2);
	}
	.subtask-hint em { color: var(--text); font-style: normal; font-weight: 600; }
	.subtask-hint button {
		background: none;
		border: none;
		cursor: pointer;
		color: var(--text2);
		padding: 0 0.2rem;
		font-size: 0.9rem;
		line-height: 1;
		margin-left: auto;
	}
	.price-btn {
		min-width: 72px;
		padding: 0.25rem 0.4rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg2);
		color: var(--text);
		font-size: 0.9rem;
		cursor: pointer;
		text-align: right;
		flex-shrink: 0;
	}
	.price-btn.editing {
		border-color: var(--accent);
		background: var(--bg);
		font-weight: 700;
	}
	.qty-btn {
		min-width: 42px;
		padding: 0.25rem 0.4rem;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg2);
		color: var(--text2);
		font-size: 0.85rem;
		cursor: pointer;
		text-align: center;
		flex-shrink: 0;
	}
	.qty-btn.editing {
		border-color: var(--accent);
		background: var(--bg);
		color: var(--text);
		font-weight: 700;
	}
	.del-btn {
		background: none;
		border: none;
		font-size: 1.1rem;
		color: var(--text2);
		cursor: pointer;
		flex-shrink: 0;
		min-width: 40px;
		min-height: 44px;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.drag-handle {
		background: none;
		border: none;
		padding: 0;
		cursor: grab;
		color: var(--text2);
		font-size: 1.1rem;
		user-select: none;
		flex-shrink: 0;
		min-width: 44px;
		display: flex;
		align-items: center;
		justify-content: center;
		touch-action: none;
		-webkit-user-select: none;
	}
	.drag-handle:active { color: var(--accent); }
	/* ── Universal input bar ──────────────────────────────────────── */
	.universal-bar {
		padding: 0.5rem 0.75rem 0.4rem;
		border-bottom: 1px solid var(--border);
		background: var(--bg2);
		flex-shrink: 0;
	}
	.universal-row {
		display: flex;
		align-items: flex-start;
		gap: 0.4rem;
	}
	.favourite-nav {
		display: flex;
		flex-shrink: 0;
		gap: 0.2rem;
	}
	.favourite-nav button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 2.25rem;
		min-height: 2.5rem;
		padding: 0 0.4rem;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--bg);
		color: var(--text);
		font-size: 1.5rem;
		line-height: 1;
		cursor: pointer;
	}
	.favourite-nav .favourite-position { font-size: 1rem; font-weight: 600; }
	.favourite-nav button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
	.input-wrap {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.universal-input {
		width: 100%;
		padding: 0.6rem 2.2rem 0.6rem 0.8rem; /* right pad leaves room for ✕ */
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
	.universal-input.editing { border-color: var(--accent); }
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
	.type-toggle-btn.is-folder {
		color: var(--accent);
		border-color: var(--accent);
		background: transparent;
	}
	.type-toggle-btn.is-note {
		color: var(--accent);
		border-color: var(--accent);
		background: transparent;
	}
	.input-clear {
		position: absolute;
		right: 0.4rem;
		top: 0.4rem;
		background: none;
		border: none;
		color: var(--text2);
		font-size: 1rem;
		cursor: pointer;
		padding: 0.2rem 0.3rem;
		line-height: 1;
	}
	/* ── Floating action buttons ────────────────────────────────────── */
	.fab {
		position: absolute;
		bottom: 1.25rem;
		width: 56px;
		height: 56px;
		border-radius: 50%;
		color: #fff;
		font-size: 2rem;
		line-height: 1;
		border: none;
		cursor: pointer;
		box-shadow: 0 4px 12px rgba(0,0,0,0.25);
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 10;
	}
	.fab-right { right: 1.25rem; background: var(--accent); }
	.fab-left  { left: 1.25rem; background: var(--accent); }
	.fab-confirm { background: #22c55e; font-size: 1.8rem; }
	.fab-cancel  { background: #ef4444; font-size: 1.8rem; }
	.keypad-area {
		flex-shrink: 0;
		border-top: 2px solid var(--accent);
		background: var(--bg2);
	}
	.keypad-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.5rem 1rem;
		font-size: 0.9rem;
	}
	.keypad-header button {
		padding: 0.35rem 0.9rem;
		background: var(--accent);
		color: #fff;
		border: none;
		border-radius: 8px;
		font-size: 0.9rem;
		cursor: pointer;
	}
	.nearby-return-link {
		flex-shrink: 0;
		align-self: center;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 1.3rem;
		min-width: 1.8rem;
		min-height: 1.8rem;
		border-radius: 6px;
		text-decoration: none;
	}
	.nearby-return-link:hover { background: var(--bg3); }
	.nearby-return-link:focus-visible { outline: 2px solid var(--accent); }
	.item-row.linked-item {
		position: relative;
		padding-left: calc(var(--row-pad-left) + 4px);
	}
	.item-row.linked-item::before {
		content: '';
		position: absolute;
		left: 0;
		top: .25rem;
		bottom: .25rem;
		width: 4px;
		border-radius: 2px;
		background: var(--accent);
		pointer-events: none;
	}

	@media (max-width: 600px) {
		.item-list {
			--row-pad-left: 0.15rem;
			--row-pad-right: 0.25rem;
			--row-indent: 1.25rem;
		}
		.item-row, .priced-top { gap: 0.1rem; }
		.journal-date { padding-left: calc(var(--row-icon-width) + 0.1rem); }
		.collapse-toggle { width: 0.95rem; margin: 0; }
		.drag-handle { min-width: 24px; }
	}
	.sel-move-section > .sel-move-btn { margin-top: 0.5rem; }
</style>
