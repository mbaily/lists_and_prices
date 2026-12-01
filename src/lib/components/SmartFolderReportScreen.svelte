<script lang="ts">
	import { appUrl } from '$lib/urls';
	import { docState, getDoc } from '$lib/yjsStore.svelte';
	import { readWikiPage } from '$lib/wiki/data';
	import { slugifyWikiPage } from '$lib/wiki/dokuwiki';
	import { settings } from '$lib/settings.svelte';
	import {
		readFolders,
		readLists,
		readAllItems,
		isFolderEffectivelyArchived,
		isListEffectivelyArchived,
		isItemDone,
		type Item,
		type Folder
	} from '$lib/data';
	import { getSmartFolders, showReportContents } from '$lib/smartFolders.svelte';
	import { buildReportContents, reportAnchor, type ReportContentsEntry } from '$lib/reportContents';
	import { reportTodoCheckbox } from '$lib/reportTodoCheckbox';
	import '$lib/reportContents.css';
	import { base } from '$app/paths';
	import { reportNameParts, reportIncludes, reportPlainName, type ReportInclude } from '$lib/reportIncludes';
	import { calendarLine, type CalendarSection } from '$lib/calendarInclude';
	import type { BillSection } from '$lib/billsInclude';
	import { simpleTodoPageUrl } from '$lib/simpleTodo';
	import BillsInclude from './BillsInclude.svelte';
	import CalendarInclude from './CalendarInclude.svelte';

	let { reportName, mode = 'smart-folder', onBack }: { reportName: string; mode?: 'smart-folder' | 'favourites'; onBack: () => void } = $props();

	type ItemEntry = { id: string; name: string; date: string; isNote: boolean; done: boolean; includes: ReportInclude[]; children: ItemEntry[] };
	type ListBlock = { listName: string; listId: string; items: ItemEntry[] };
	type FolderBlock = { folderName: string; folderId: string; parentId: string | null; lists: ListBlock[] };

	function formatDate(createdAt: string | null): string {
		return createdAt
			? new Date(createdAt).toLocaleDateString('en-GB', {
					day: '2-digit',
					month: '2-digit',
					year: '2-digit'
				})
			: '';
	}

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
				date: formatDate(i.createdAt),
				isNote: i.note,
				done: isItemDone(i, folder),
				includes: reportIncludes(i.name),
				children: buildItemTree(allListItems, i.id, folder)
			}));
	}

	const folderBlocks = $derived.by((): FolderBlock[] => {
		void docState.version;
		const allFolders = readFolders();
		const allLists = readLists();
		const allItems = readAllItems();
		const folderIds = getSmartFolders()[reportName] ?? [];

		const reportFolders = allFolders
			.filter((f) => !isFolderEffectivelyArchived(f.id, allFolders))
			.filter((f) => {
				if (mode === 'favourites') {
					return f.favourite || allLists.some((l) => l.folderId === f.id && l.favourite);
				}
				return folderIds.includes(f.id);
			})
			.sort((a, b) => a.order - b.order);

		const result: FolderBlock[] = [];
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
				const listItems = allItems.filter((i) => i.listId === list.id);
				const topItems = listItems
					// Top-level notes only appear when they include bills or calendar events.
					.filter(
						(i) => !isItemDone(i, folder) && !i.heading && (!i.note || reportIncludes(i.name).length > 0) && (i.parentId ?? null) === null
					)
					.sort((a, b) => a.order - b.order)
					.map((i) => ({
						id: i.id,
						name: i.name,
						date: formatDate(i.createdAt),
						isNote: i.note,
						done: isItemDone(i, folder),
						includes: reportIncludes(i.name),
						children: buildItemTree(listItems, i.id, folder)
					}));
				if (topItems.length > 0) {
					blocks.push({ listName: list.name, listId: list.id, items: topItems });
				}
			}
			if (blocks.length > 0) result.push({ folderName: folder.name, folderId: folder.id, parentId: folder.parentId, lists: blocks });
		}
		return result;
	});

	// ── Bills and calendar includes, loaded once from Simple Todo for the whole report ──
	function collectSections(): { bills: BillSection[]; calendar: CalendarSection[] } {
		const bills = new Set<BillSection>();
		const calendar = new Set<CalendarSection>();
		const visit = (entries: ItemEntry[]) => {
			for (const entry of entries) {
				for (const include of entry.includes) {
					if (include.type === 'bills') bills.add(include.section);
					else calendar.add(include.section);
				}
				visit(entry.children);
			}
		};
		for (const fb of folderBlocks) for (const lb of fb.lists) visit(lb.items);
		return { bills: [...bills].sort(), calendar: [...calendar].sort() };
	}
	const includeSections = $derived.by(collectSections);
	// Keep the arrays stable while the set of sections is unchanged, so the loaders do not refetch.
	let billSectionsUsed = $state<BillSection[]>([]);
	let calendarSectionsUsed = $state<CalendarSection[]>([]);
	$effect(() => {
		const { bills, calendar } = includeSections;
		if (bills.join() !== billSectionsUsed.join()) billSectionsUsed = bills;
		if (calendar.join() !== calendarSectionsUsed.join()) calendarSectionsUsed = calendar;
	});
	let billsLoader = $state<BillsInclude | undefined>();
	let calendarLoader = $state<CalendarInclude | undefined>();
	const calendarUrl = simpleTodoPageUrl('calendar', base);
	const billsUrl = simpleTodoPageUrl('bills', base);

	type IncludeLine = { text: string; important?: boolean; muted?: boolean };
	function includeLines(include: ReportInclude): IncludeLine[] {
		if (include.type === 'bills') {
			const view = billsLoader?.sectionView(include.section);
			if (!view || view.status === 'loading') return [{ text: 'Loading bills…', muted: true }];
			if (view.status === 'error') return [{ text: view.message, muted: true }];
			if (view.status === 'unavailable') return [{ text: 'Section unavailable.', muted: true }];
			return view.entries.length ? view.entries.map((text) => ({ text })) : [{ text: 'No entries.', muted: true }];
		}
		const view = calendarLoader?.sectionView(include.section);
		if (!view || view.status === 'loading') return [{ text: 'Loading calendar events…', muted: true }];
		if (view.status === 'error') return [{ text: view.message, muted: true }];
		if (view.status === 'unavailable') return [{ text: 'Section unavailable.', muted: true }];
		// The report lists outstanding work, so completed events are left out.
		const open = view.entries.filter((entry) => !entry.completed);
		return open.length ? open.map((entry) => ({ text: calendarLine(entry.label, entry.title), important: entry.isImportant })) : [{ text: 'No events.', muted: true }];
	}
	/** One item's lines; a bill or event shown by an earlier section of the same item is not repeated. */
	function itemIncludeLines(item: ItemEntry): { include: ReportInclude; lines: IncludeLine[] }[] {
		const seen = new Set<string>();
		return item.includes.map((include) => ({
			include,
			lines: includeLines(include).filter((line) => line.muted || (!seen.has(line.text) && !!seen.add(line.text)))
		}));
	}

	// Lookup maps for resolving [[ref]] display names
	const allItemsById = $derived.by((): Map<string, Item> => {
		void docState.version;
		return new Map(readAllItems().map((i) => [i.id, i]));
	});
	const allListsById = $derived.by(() => {
		void docState.version;
		return new Map(readLists().map((l) => [l.id, l]));
	});
	const allFoldersById = $derived.by(() => {
		void docState.version;
		return new Map(readFolders().map((f) => [f.id, f]));
	});

	function resolveRefName(type: string, id: string): string {
		if (type === 'list-ref') return allListsById.get(id)?.name ?? '…';
		if (type === 'folder-ref') return allFoldersById.get(id)?.name ?? '…';
		if (type === 'wiki-ref') {
			try {
				const p = readWikiPage(getDoc(), id);
				return p ? `📖 ${p.title}` : `📖 ${id}`;
			} catch {
				return `📖 ${id}`;
			}
		}
		return allItemsById.get(id)?.name ?? '…';
	}

	const contents = $derived(mode === 'smart-folder' && showReportContents(reportName)
		? buildReportContents(folderBlocks, name => reportNameParts(name).map(part => {
			if (part.type === 'include') return part.label;
			if (part.type === 'item-ref' || part.type === 'list-ref' || part.type === 'folder-ref' || part.type === 'wiki-ref') return resolveRefName(part.type, part.value);
			return part.value;
		}).join('')) : []);
	const hasContents = $derived(contents.length > 0);

	let copyStatus = $state<'idle' | 'copied'>('idle');
	let copyTimeout: ReturnType<typeof setTimeout> | null = null;

	import { onDestroy } from 'svelte';
	onDestroy(() => {
		if (copyTimeout) clearTimeout(copyTimeout);
	});

	function navigate(url: string) {
		const a = document.createElement('a');
		a.href = url;
		a.target = '_blank';
		a.rel = 'noopener noreferrer';
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
	}

	function navigateToList(listId: string) { navigate(appUrl(`/#l/${listId}`)); }
	function navigateToFolder(folderId: string) {
		// Build the full ancestor path so the breadcrumb is correct for nested folders
		const allFolders = readFolders();
		const ancestors: string[] = [];
		let fid: string | null = folderId;
		const visited = new Set<string>();
		while (fid !== null) {
			if (visited.has(fid)) break;
			visited.add(fid);
			ancestors.unshift(fid);
			const f = allFolders.find((x) => x.id === fid);
			fid = f?.parentId ?? null;
		}
		navigate(appUrl(`/#f/${ancestors.join('/')}`));
	}

	function addItemLines(lines: string[], items: ItemEntry[], indent: string) {
		for (const item of items) {
			const prefix = item.isNote ? '↳ ' : '• ';
			lines.push(`${indent}${prefix}${reportPlainName(item.name)}${item.date ? `  (${item.date})` : ''}`);
			for (const block of itemIncludeLines(item)) {
				for (const line of block.lines) lines.push(`${indent}    - ${line.muted ? `(${line.text})` : line.text}${line.important ? '  ⚠️ Important' : ''}`);
			}
			if (item.children.length > 0) addItemLines(lines, item.children, indent + '  ');
		}
	}

	async function copyAsText() {
		const lines: string[] = [`SMART FOLDER: ${reportName}`, ''];
		if (folderBlocks.length === 0) {
			lines.push('(No uncompleted todos found)');
		} else {
			for (const fb of folderBlocks) {
				lines.push(fb.folderName);
				for (const lb of fb.lists) {
					lines.push(`  ${lb.listName}`);
					addItemLines(lines, lb.items, '    ');
				}
				lines.push('');
			}
		}
		try {
			await navigator.clipboard.writeText(lines.join('\n'));
			copyStatus = 'copied';
			copyTimeout = setTimeout(() => (copyStatus = 'idle'), 2000);
		} catch {
			/* silently fail */
		}
	}
</script>

<div class="rf-screen" style="--rf-font-size: {settings.reportFontSize}px">
	<header class="rf-header">
		<button class="rf-back" onclick={onBack} aria-label="Back">←</button>
		<span class="rf-title">📋 {reportName}</span>
		<button
			class="rf-copy"
			class:copied={copyStatus === 'copied'}
			onclick={copyAsText}
			title="Copy as text"
		>
			{copyStatus === 'copied' ? '✓' : '⎘'}
		</button>
	</header>

	<!-- Invisible loaders: fetch each bills and calendar section once for the whole report. -->
	{#if billSectionsUsed.length}<BillsInclude bind:this={billsLoader} sections={billSectionsUsed} displaySections={[]} />{/if}
	{#if calendarSectionsUsed.length}<CalendarInclude bind:this={calendarLoader} sections={calendarSectionsUsed} displaySections={[]} />{/if}

	<div class="rf-scroll">
		<div class:report-layout={hasContents}>
			{#if hasContents}
				<nav class="report-contents" aria-label="Table of contents">
					<details open>
						<summary>
							<span class="report-contents-show">Show contents</span>
							<span class="report-contents-hide">Hide contents</span>
							<span class="report-contents-rail-icon" aria-hidden="true">›</span>
						</summary>
						{#snippet renderContents(entries: ReportContentsEntry[])}
							<ul>
								{#each entries as entry (entry.id)}
									<li class:report-folder-entry={entry.kind === 'folder' && entry.children.length > 0}>
										<a href={'#' + entry.id}>{entry.label}</a>
										{#if entry.kind === 'folder' && entry.children.length > 0}
											<details>
												<summary aria-label={'Toggle ' + entry.label}></summary>
												{@render renderContents(entry.children)}
											</details>
										{:else if entry.children.length > 0}
											{@render renderContents(entry.children)}
										{/if}
									</li>
								{/each}
							</ul>
						{/snippet}
						{@render renderContents(contents)}
					</details>
				</nav>
			{/if}
			<main>
				{#if folderBlocks.length === 0}
					<p class="rf-empty">(No uncompleted todos found)</p>
				{:else}
					{#each folderBlocks as fb}
						<div class="rf-folder-block">
							<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
							<div class="rf-folder-name rf-clickable" id={hasContents ? reportAnchor('folder', fb.folderId) : undefined} tabindex={hasContents ? -1 : undefined} onclick={() => navigateToFolder(fb.folderId)}>{fb.folderName}</div>
							{#each fb.lists as lb}
								<div class="rf-list-block">
									<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
									<div class="rf-list-name rf-clickable" id={hasContents ? reportAnchor('list', lb.listId) : undefined} tabindex={hasContents ? -1 : undefined} onclick={() => navigateToList(lb.listId)}>{lb.listName}</div>
									{#snippet renderItem(item: ItemEntry, depth: number)}
										<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
										<div class="rf-item rf-clickable" id={hasContents && depth === 0 ? reportAnchor('item', item.id) : undefined} tabindex={hasContents && depth === 0 ? -1 : undefined} style="margin-left: {depth * 2}ch" onclick={() => navigateToList(lb.listId)}>
											{#if item.isNote}<span class="rf-note-mark">↳ </span>{:else if mode === 'smart-folder'}
												{@const checkbox = reportTodoCheckbox(item.done)}
												<span class="rf-bullet" role="img" aria-label={checkbox.label}>{checkbox.symbol}</span>{' '}
											{:else}<span class="rf-bullet">• </span>{/if}{#each reportNameParts(item.name) as part}{#if part.type === 'include'}<a class="rf-ref-pill" href={part.include.type === 'bills' ? billsUrl : calendarUrl} target="_blank" rel="noopener noreferrer" onclick={(e) => e.stopPropagation()}>{part.label}</a>{:else}{#if part.type === 'url'}<a class="rf-url" href={part.value} target="_blank" rel="noopener noreferrer" onclick={(e) => e.stopPropagation()}>{part.value}</a>{:else if part.type === 'tag'}<span class="rf-tag-pill" onclick={(e) => e.stopPropagation()}>{part.value}</span>{:else if part.type === 'item-ref' || part.type === 'list-ref' || part.type === 'folder-ref' || part.type === 'wiki-ref'}<a class="rf-ref-pill" href={part.type === 'wiki-ref' ? `#wiki:${encodeURI(slugifyWikiPage(part.value))}` : `#l/${encodeURIComponent(lb.listId)}`} onclick={(e) => { e.stopPropagation(); if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; if (part.type !== 'wiki-ref') { e.preventDefault(); navigateToList(lb.listId); } }}>{resolveRefName(part.type, part.value)}</a>{:else}{part.value}{/if}{/if}{/each}{#if item.date}<span class="rf-date"> ({item.date})</span>{/if}
										</div>
										{#each itemIncludeLines(item) as block}
											{#each block.lines as line}
												<div class="rf-include-line" class:rf-include-muted={line.muted} class:rf-important={line.important} style="margin-left: {(depth + 1) * 2}ch">
													{#if line.muted}{line.text}{:else}<span class="rf-bullet">- </span><a class="rf-include-link" href={block.include.type === 'bills' ? billsUrl : calendarUrl} target="_blank" rel="noopener noreferrer">{line.text}</a>{#if line.important}<span class="rf-important-badge"> ⚠️ Important</span>{/if}{/if}
												</div>
											{/each}
										{/each}
										{#each item.children as child}
											{@render renderItem(child, depth + 1)}
										{/each}
									{/snippet}
									{#each lb.items as item}
										{@render renderItem(item, 0)}
									{/each}
								</div>
							{/each}
						</div>
					{/each}
				{/if}
			</main>
		</div>
	</div>
</div>

<style>
	.rf-screen {
		display: flex;
		flex-direction: column;
		height: 100dvh;
		background: #000;
		color: #fff;
		font-family: ui-monospace, 'Cascadia Code', 'Fira Mono', monospace;
		font-size: var(--rf-font-size, 14px);
	}
	.rf-header {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.75rem 1rem;
		border-bottom: 1px solid #333;
		flex-shrink: 0;
	}
	.rf-back {
		background: none;
		border: none;
		color: #cba6f7;
		font-size: 1.3rem;
		cursor: pointer;
		padding: 0;
		line-height: 1;
	}
	.rf-title {
		flex: 1;
		font-weight: 700;
		color: #cba6f7;
		font-size: 1em;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rf-copy {
		background: #cba6f7;
		color: #000;
		border: none;
		border-radius: 8px;
		padding: 0.35rem 0.8rem;
		font-size: 0.85em;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
		opacity: 0.9;
		transition: background 0.15s;
	}
	.rf-copy.copied { background: #a6e3a1; }

	.rf-scroll {
		flex: 1;
		overflow-y: auto;
		padding: 1.5rem 2rem 4rem;
		line-height: 1.6;
		--report-contents-offset: 5rem;
	}
	.rf-folder-block {
		margin-bottom: 1.5rem;
	}
	.rf-folder-name {
		font-weight: 700;
		color: #89b4fa;
		padding-bottom: 0.15rem;
		border-bottom: 1px solid #333;
		margin-bottom: 0.4rem;
	}
	.rf-list-block {
		margin-left: 2ch;
		margin-top: 0.6rem;
	}
	.rf-list-name {
		color: #a6e3a1;
		font-style: italic;
		margin-bottom: 0.15rem;
	}
	.rf-item {
		margin-left: 0;
		color: #fff;
		word-break: break-word;
	}
	.rf-clickable {
		cursor: pointer;
	}
	.rf-note-mark {
		color: #888;
	}
	.rf-bullet {
		color: #888;
	}
	.rf-date {
		color: #888;
		font-size: 0.85em;
	}
	.rf-empty {
		color: #888;
	}
	.rf-ref-pill {
		background: #313244;
		color: #cba6f7;
		border-radius: 4px;
		padding: 0 0.3em;
		font-size: 0.9em;
		cursor: pointer;
		text-decoration: underline dotted;
	}
	.rf-ref-pill:hover {
		background: #45475a;
	}
	.rf-url {
		color: #89b4fa;
		word-break: break-all;
	}
	.rf-include-line {
		color: #ddd;
		word-break: break-word;
	}
	.rf-include-link {
		color: inherit;
		text-decoration: none;
	}
	.rf-include-link:hover { text-decoration: underline; }
	.rf-include-muted {
		color: #888;
		font-style: italic;
	}
	.rf-important {
		border-left: 3px solid #f87171;
		padding-left: 4px;
		background: rgba(220, 38, 38, 0.2);
	}
	.rf-important-badge {
		color: #fca5a5;
		font-size: 0.85em;
	}
	.rf-tag-pill {
		color: #f38ba8;
	}
</style>
