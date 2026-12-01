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
		readListFolders,
		isFolderEffectivelyArchived,
		isListEffectivelyArchived,
		isItemDone,
		type Item,
		type Folder,
		type ListFolder,
		type ListMeta
	} from '$lib/data';
	import { getSmartFolders, getReportQueries, showReportContents } from '$lib/smartFolders.svelte';
	import { buildReportContents, reportAnchor, type ReportContentsEntry } from '$lib/reportContents';
	import { reportTodoCheckbox } from '$lib/reportTodoCheckbox';
	import '$lib/reportContents.css';
	import '$lib/smartReport.css';
	import smartReportCss from '$lib/smartReport.css?raw';
	import reportContentsCss from '$lib/reportContents.css?raw';
	import tripStopsReportCss from '$lib/tripStopsReport.css?raw';
	import { buildListReportEntries, parseSmartReportQuery, resolveSmartReportQuery, type ListReportNode, type QueryReportSection, type ReportTodoFilter } from '$lib/smartReportQuery';
	import { compareOrder } from '$lib/hierarchy';
	import { DEFAULT_TRIP_STOP_RADIUS } from '$lib/tripStopRadius';
	import { TRIP_STOPS_REPORT_TITLE } from '$lib/tripStopsReport';
	import NearbyErrandsScreen from './NearbyErrandsScreen.svelte';
	import TripStopsReportLines from './TripStopsReportLines.svelte';
	import { base } from '$app/paths';
	import { reportNameParts, reportIncludes, reportPlainName, type ReportInclude } from '$lib/reportIncludes';
	import { calendarLine, type CalendarSection } from '$lib/calendarInclude';
	import type { BillSection } from '$lib/billsInclude';
	import { simpleTodoPageUrl } from '$lib/simpleTodo';
	import BillsInclude from './BillsInclude.svelte';
	import CalendarInclude from './CalendarInclude.svelte';

	let { reportName, mode = 'smart-folder', onBack }: { reportName: string; mode?: 'smart-folder' | 'favourites'; onBack: () => void } = $props();

	type ItemEntry = { id: string; name: string; date: string; isNote: boolean; done: boolean; includes: ReportInclude[]; children: ItemEntry[] };
	type ListContentEntry = ListReportNode<ItemEntry>;
	type ListBlock = { listName: string; listId: string; entries: ListContentEntry[] };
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

	function buildListBlock(list: ListMeta, items: Item[], folder: Folder | null, filter: ReportTodoFilter,
		listFolders: ListFolder[] = [], listFolderDepth?: number, separateListFolders = false): ListBlock {
		const children = new Map<string | null, Map<string | null, Item[]>>();
		for (const item of items) {
			if (item.listId !== list.id || item.heading) continue;
			const folderId = separateListFolders ? item.listFolderId ?? null : null;
			const container = children.get(folderId) ?? new Map<string | null, Item[]>();
			const parentId = item.parentId ?? null;
			const siblings = container.get(parentId) ?? [];
			siblings.push(item);
			container.set(parentId, siblings);
			children.set(folderId, container);
		}
		for (const container of children.values()) {
			for (const siblings of container.values()) siblings.sort(compareOrder);
		}
		function buildItem(folderId: string | null, item: Item, atRoot: boolean): ItemEntry[] {
			const includes = reportIncludes(item.name);
			const done = isItemDone(item, folder);
			if (filter === 'open' && done && (atRoot || !item.note)) return [];
			if (filter === 'completed' && !done && !item.note) return buildChildren(folderId, item.id, atRoot);
			if (atRoot && item.note && !includes.length) return [];
			return [{
				id: item.id,
				name: item.name,
				date: formatDate(item.createdAt),
				isNote: item.note,
				done,
				includes,
				children: buildChildren(folderId, item.id, false)
			}];
		}
		function buildChildren(folderId: string | null, parentId: string | null, atRoot: boolean): ItemEntry[] {
			return (children.get(folderId)?.get(parentId) ?? []).flatMap(item => buildItem(folderId, item, atRoot));
		}
		return {
			listId: list.id,
			listName: list.name,
			entries: buildListReportEntries(
				folderId => (children.get(folderId)?.get(null) ?? []).map(item => ({
					id: item.id,
					order: item.order,
					entries: buildItem(folderId, item, true)
				})),
				listFolders,
				list.id,
				listFolderDepth
			)
		};
	}

	const querySource = $derived(mode === 'smart-folder' ? getReportQueries().get(reportName) : undefined);
	const reportInputs = $derived.by(() => {
		void docState.version;
		return { folders: readFolders(), lists: readLists(), items: readAllItems() };
	});
	const queryResult = $derived.by((): { sections: QueryReportSection[]; messages: string[]; contents: boolean } | null => {
		if (querySource === undefined) return null;
		try {
			const query = parseSmartReportQuery(querySource);
			const { folders, lists } = reportInputs;
			return {
				...resolveSmartReportQuery(query,
					folders.filter(folder => !isFolderEffectivelyArchived(folder.id, folders)),
					lists.filter(list => list.type !== 'divider' && !isListEffectivelyArchived(list, folders))),
				contents: query.contents
			};
		} catch (error) {
			return { sections: [], messages: [error instanceof Error ? error.message : 'Invalid report query.'], contents: false };
		}
	});

	const folderBlocks = $derived.by((): FolderBlock[] => {
		const { folders, lists, items } = reportInputs;
		if (queryResult) {
			const listFolders = queryResult.sections.some(section => section.kind === 'folder' && section.lists.some(list => list.listFolderDepth))
				? readListFolders() : [];
			return queryResult.sections.flatMap(section => section.kind === 'trip' ? [] : [{
				folderId: section.folder?.id ?? '',
				folderName: section.folder?.name ?? 'Root',
				parentId: section.folder?.parentId ?? null,
				lists: section.lists.map(({ list, todos, listFolderDepth }) => buildListBlock(list, items, section.folder, todos, listFolders, listFolderDepth, true))
			}]);
		}
		const folderIds = getSmartFolders()[reportName] ?? [];
		const reportFolders = folders
			.filter(folder => !isFolderEffectivelyArchived(folder.id, folders))
			.filter(folder => mode === 'favourites'
				? folder.favourite || lists.some(list => list.folderId === folder.id && list.favourite)
				: folderIds.includes(folder.id))
			.sort((a, b) => a.order - b.order);
		return reportFolders.flatMap(folder => {
			const blocks = lists
				.filter(list => list.folderId === folder.id && !isListEffectivelyArchived(list, folders) && !list.done)
				.filter(list => mode !== 'favourites' || list.favourite || folder.favourite)
				.sort((a, b) => a.order - b.order)
				.map(list => buildListBlock(list, items, folder, 'open'))
				.filter(block => block.entries.length > 0);
			return blocks.length ? [{ folderName: folder.name, folderId: folder.id, parentId: folder.parentId, lists: blocks }] : [];
		});
	});

	type ReportBlock = { kind: 'folder'; block: FolderBlock } | Extract<QueryReportSection, { kind: 'trip' }>;
	const reportBlocks = $derived.by((): ReportBlock[] => {
		if (!queryResult) return folderBlocks.map(block => ({ kind: 'folder', block }));
		let folderIndex = 0;
		return queryResult.sections.map(section => section.kind === 'trip' ? section : { kind: 'folder', block: folderBlocks[folderIndex++] });
	});
	const tripAnchor = 'report-section-trip-stops';
	let reportLayout = $state<HTMLDivElement>();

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
		const visitListEntries = (entries: ListContentEntry[]) => {
			for (const entry of entries) {
				if (entry.kind === 'item') visit([entry.item]);
				else visitListEntries(entry.entries);
			}
		};
		for (const fb of folderBlocks) {
			for (const lb of fb.lists) visitListEntries(lb.entries);
		}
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

	const contents = $derived.by((): ReportContentsEntry[] => {
		if (mode !== 'smart-folder' || !(queryResult ? queryResult.contents : showReportContents(reportName))) return [];
		const entries = buildReportContents(folderBlocks, name => reportNameParts(name).map(part => {
			if (part.type === 'include') return part.label;
			if (part.type === 'item-ref' || part.type === 'list-ref' || part.type === 'folder-ref' || part.type === 'wiki-ref') return resolveRefName(part.type, part.value);
			return part.value;
		}).join(''));
		const tripIndex = reportBlocks.findIndex(section => section.kind === 'trip');
		if (tripIndex !== -1) {
			const laterIds = new Set(reportBlocks.slice(tripIndex + 1).flatMap(section => section.kind === 'folder' ? [reportAnchor('folder', section.block.folderId)] : []));
			const before = entries.findIndex(entry => laterIds.has(entry.id));
			entries.splice(before === -1 ? entries.length : before, 0, { kind: 'section', id: tripAnchor, label: TRIP_STOPS_REPORT_TITLE, children: [] });
		}
		return entries;
	});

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

	function navigateToList(listId: string, folderId: string | null = null) {
		const listPath = encodeURIComponent(listId);
		navigate(appUrl(folderId ? `/#l/${listPath}/${encodeURIComponent(folderId)}` : `/#l/${listPath}`));
	}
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
		if (queryResult) {
			lines.push(reportLayout?.querySelector('main')?.innerText ?? '');
		} else if (folderBlocks.length === 0) {
			lines.push('(No uncompleted todos found)');
		} else {
			for (const fb of folderBlocks) {
				lines.push(fb.folderName);
				for (const lb of fb.lists) {
					lines.push(`  ${lb.listName}`);
					addItemLines(lines, lb.entries.flatMap(entry => entry.kind === 'item' ? [entry.item] : []), '    ');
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
	function openQuerySnapshot() {
		if (!reportLayout) return;
		const layout = reportLayout.cloneNode(true) as HTMLDivElement;
		for (const link of layout.querySelectorAll<HTMLAnchorElement>('a[href]')) {
			if (link.getAttribute('href')?.startsWith('#report-')) continue;
			link.href = link.href;
		}
		for (const target of layout.querySelectorAll('.rf-clickable')) target.classList.remove('rf-clickable');
		const title = document.createElement('span');
		title.textContent = reportName;
		const safeTitle = title.innerHTML;
		const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle}</title>
<style>body { margin: 0; } ${smartReportCss} ${reportContentsCss} ${tripStopsReportCss}</style>
</head>
<body>
<div class="rf-screen" style="--rf-font-size: ${settings.reportFontSize}px">
<header class="rf-header"><h1 class="rf-title">${safeTitle}</h1></header>
<div class="rf-scroll">${layout.outerHTML}</div>
</div>
</body>
</html>`;
		const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
		navigate(url);
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
	}

</script>

<div class="rf-screen" style="--rf-font-size: {settings.reportFontSize}px">
	<header class="rf-header">
		<button class="rf-back" onclick={onBack} aria-label="Back">←</button>
		<h1 class="rf-title">📋 {reportName}</h1>
		{#if queryResult}
			<button class="rf-copy" onclick={() => window.print()}>Print</button>
			<button class="rf-copy" onclick={openQuerySnapshot}>HTML snapshot</button>
		{/if}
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
		<div class:report-layout={hasContents} bind:this={reportLayout}>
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
				{#each queryResult?.messages ?? [] as message}
					<p class="rf-query-message" role="status">{message}</p>
				{/each}
				{#if reportBlocks.length === 0}
					<p class="rf-empty">{queryResult ? 'No sections matched this query.' : '(No uncompleted todos found)'}</p>
				{:else}
					{#each reportBlocks as section}
						{#if section.kind === 'trip'}
							<section class="rf-folder-block" aria-labelledby={tripAnchor}>
								<h2 class="rf-folder-name" id={tripAnchor} tabindex="-1">{TRIP_STOPS_REPORT_TITLE}</h2>
								<NearbyErrandsScreen reportRadius={section.radius ?? DEFAULT_TRIP_STOP_RADIUS}>
									{#snippet reportContent(plan, loading, errors)}
										<TripStopsReportLines {plan} {loading} {errors} />
									{/snippet}
								</NearbyErrandsScreen>
							</section>
						{:else}
							{@const fb = section.block}
							<div class="rf-folder-block">
								<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
								<div class="rf-folder-name" class:rf-clickable={!!fb.folderId} id={hasContents ? reportAnchor('folder', fb.folderId) : undefined} tabindex={hasContents ? -1 : undefined} onclick={() => { if (fb.folderId) navigateToFolder(fb.folderId); }}>{fb.folderName}</div>
								{#each fb.lists as lb}
									<div class="rf-list-block">
										<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
										<div class="rf-list-name rf-clickable" id={hasContents ? reportAnchor('list', lb.listId) : undefined} tabindex={hasContents ? -1 : undefined} onclick={() => navigateToList(lb.listId)}>{lb.listName}</div>
										{#snippet renderItem(item: ItemEntry, depth: number, listFolderId: string | null = null)}
											<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
											<div class="rf-item rf-clickable" id={hasContents && depth === 0 ? reportAnchor('item', item.id) : undefined} tabindex={hasContents && depth === 0 ? -1 : undefined} style="margin-left: {depth * 2}ch" onclick={() => navigateToList(lb.listId, listFolderId)}>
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
												{@render renderItem(child, depth + 1, listFolderId)}
											{/each}
										{/snippet}
										{#snippet renderListEntries(entries: ListContentEntry[], listFolderId: string | null = null)}
											{#each entries as entry (entry.kind === 'item' ? `i:${entry.item.id}` : `f:${entry.folderId}`)}
												{#if entry.kind === 'item'}
													{@render renderItem(entry.item, 0, listFolderId)}
												{:else}
													<section class="rf-list-folder-block">
														<a class="rf-list-folder-name" id={hasContents ? reportAnchor('list-folder', entry.folderId) : undefined}
															href={appUrl(`/#l/${encodeURIComponent(lb.listId)}/${encodeURIComponent(entry.folderId)}`)}
															target="_blank" rel="noopener noreferrer">{entry.folderName}</a>
														{@render renderListEntries(entry.entries, entry.folderId)}
														{#if queryResult && entry.entries.length === 0}<p class="rf-empty">No matching todos.</p>{/if}
													</section>
												{/if}
											{/each}
										{/snippet}
										{@render renderListEntries(lb.entries)}
										{#if queryResult && lb.entries.length === 0}<p class="rf-empty">No matching todos.</p>{/if}
									</div>
								{/each}
								{#if queryResult && fb.lists.length === 0}<p class="rf-empty">No lists in this folder.</p>{/if}
							</div>
						{/if}
					{/each}
				{/if}
			</main>
		</div>
	</div>
</div>
