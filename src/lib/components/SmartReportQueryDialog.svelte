<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { isFolderEffectivelyArchived, isListEffectivelyArchived, readFolders, readListFolders, readLists } from '$lib/data';
	import { MAX_REPORT_QUERY_LENGTH, REPORT_QUERY_EXAMPLE, parseSmartReportQuery, reportListFolders, resolveSmartReportQuery } from '$lib/smartReportQuery';
	import { deleteReport, saveReportQuery } from '$lib/smartFolders.svelte';

	let { initialName, initialQuery, onClose }: { initialName?: string; initialQuery?: string; onClose: () => void } = $props();
	let dialog: HTMLDialogElement;
	let name = $state(untrack(() => initialName ?? ''));
	let query = $state(untrack(() => initialQuery ?? ''));
	let error = $state('');
	let preview = $state<{ text: string; messages: string[] } | null>(null);
	const titleId = $props.id();

	onMount(() => dialog.showModal());

	function save(event: SubmitEvent) {
		event.preventDefault();
		try {
			saveReportQuery(name, query, initialName !== undefined);
			dialog.close();
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not save query.';
		}
	}

	function previewQuery() {
		error = '';
		try {
			const folders = readFolders();
			const activeFolders = folders.filter(folder => !isFolderEffectivelyArchived(folder.id, folders));
			const lists = readLists().filter(list => list.type !== 'divider' && !isListEffectivelyArchived(list, folders));
			const { sections, messages } = resolveSmartReportQuery(parseSmartReportQuery(query), activeFolders, lists);
			const listFolders = sections.some(section => section.kind === 'folder' && section.lists.some(list => list.listFolderDepth))
				? readListFolders() : [];
			preview = {
				text: sections.map(section => section.kind === 'trip' ? 'Trip Stops' :
					`${section.folder?.name ?? 'Root'}: ${section.lists.map(({ list, listFolderDepth }) => {
						const inside = reportListFolders(listFolders, list.id, listFolderDepth).map(({ folder }) => folder.name);
						return inside.length ? `${list.name} [${inside.join(', ')}]` : list.name;
					}).join(', ') || 'no lists'}`).join('\n'),
				messages
			};
		} catch (cause) {
			error = cause instanceof Error ? cause.message : 'Could not preview query.';
		}
	}
</script>

<dialog bind:this={dialog} aria-labelledby={titleId} onclose={onClose}>
	<form onsubmit={save}>
		<h2 id={titleId}>{initialName === undefined ? 'New query report' : 'Edit query report'}</h2>
		<label>Report name
			<input bind:value={name} readonly={initialName !== undefined} required />
		</label>
		<label>Query
			<textarea bind:value={query} maxlength={MAX_REPORT_QUERY_LENGTH} rows="8" spellcheck="false"
				placeholder={REPORT_QUERY_EXAMPLE} oninput={() => { error = ''; preview = null; }} required></textarea>
		</label>
		<details>
			<summary>Query syntax</summary>
			<p>Use one statement per line. The <code>/</code> selects subfolders and the <code>|</code> selects lists inside the resulting folders. Positions start at 1 and use the folder’s saved order.</p>
			<pre>{REPORT_QUERY_EXAMPLE}</pre>
			<button type="button" onclick={() => { query = REPORT_QUERY_EXAMPLE; error = ''; preview = null; }}>Use example</button>
			<ul>
				<li><code>FOLDER "Projects" / LAST FOLDER | FIRST 2 LISTS</code></li>
				<li><code>FOLDER ID "folder-id" / NTH 2 FOLDER | LISTS 2 TO 4</code></li>
				<li><code>ROOT / FIRST FOLDER / ALL DESCENDANT FOLDERS</code></li>
				<li><code>FOLDER "Projects" INCLUDE WORKSPACE FOLDERS</code> (or <code>INCLUDE SUBFOLDERS</code>) includes Projects and its workspace subfolders. Add <code>DEPTH 1</code> for direct subfolders only, or <code>DEPTH 2</code> for two levels.</li>
				<li><code>FOLDER "Projects" | FIRST 3 LISTS INCLUDE LIST FOLDERS</code> (or <code>INCLUDE LIST SUBFOLDERS</code>) includes subfolders inside each selected list. Add <code>DEPTH 1</code>, <code>DEPTH 2</code>, etc., or combine both clauses on one line.</li>
				<li><code>FOLDERS MATCHING "Log" | LISTS MATCHING "Daily"</code></li>
				<li><code>ROOT | LIST ID "list-id"</code></li>
				<li>Add <code>WITH ALL TODOS</code> or <code>WITH COMPLETED TODOS</code> to a selection. The default is open todos.</li>
				<li><code>TOC</code> adds a contents sidebar. <code>TRIP STOPS WITHIN 10 KM</code> uses a specific radius.</li>
			</ul>
		</details>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		{#if preview}
			<div role="status" class="preview">
				{#if preview.text}<pre>{preview.text}</pre>{/if}
				{#each preview.messages as message}<p>{message}</p>{/each}
			</div>
		{/if}
		<div class="actions">
			{#if initialName !== undefined}
				<button type="button" class="delete" onclick={() => {
					if (confirm(`Delete the report “${initialName}”?`)) { deleteReport(initialName); dialog.close(); }
				}}>Delete</button>
			{/if}
			<button type="button" onclick={() => dialog.close()}>Cancel</button>
			<button type="button" onclick={previewQuery}>Preview selection</button>
			<button type="submit" class="primary">Save</button>
		</div>
	</form>
</dialog>

<style>
	dialog { width: min(43rem, calc(100% - 2rem)); max-height: calc(100dvh - 2rem); padding: 1.25rem; border: 1px solid var(--border); border-radius: 12px; background: var(--bg); color: var(--text); }
	dialog::backdrop { background: #0008; }
	form, label { display: grid; gap: 0.5rem; }
	form { gap: 0.85rem; }
	h2, p, pre { margin: 0; }
	input, textarea { width: 100%; padding: 0.6rem; border: 1px solid var(--border); border-radius: 6px; background: var(--bg2); color: var(--text); }
	textarea, pre, code { font-family: ui-monospace, monospace; }
	textarea { resize: vertical; }
	pre { white-space: pre-wrap; overflow-wrap: anywhere; }
	summary { cursor: pointer; }
	details p, details pre, details button { margin-block-start: 0.55rem; }
	.actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 0.5rem; }
	button { border: 1px solid var(--border); background: var(--bg2); color: var(--text); border-radius: 6px; padding: 0.5rem 0.7rem; cursor: pointer; }
	.primary { background: var(--accent); color: #fff; }
	.delete, .error { color: #e24f4f; }
	.delete { margin-inline-end: auto; }
	.preview { padding: 0.6rem; border: 1px solid var(--border); }
</style>
