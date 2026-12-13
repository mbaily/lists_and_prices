<script lang="ts">
	import { goto } from '$app/navigation';
	import { appUrl, yjsUrl } from '$lib/urls';
	import { directoryDoc, rememberNewWorkspace, workspace, selectWorkspace, syncNow, syncState, initYjs, getDocumentUsername } from '$lib/yjsStore.svelte';
	import { readDirectory, saveEntry, setDeleted, canMove, type Entry, type Kind } from '$lib/workspaces';
	import { DEFAULT } from '$lib/workspaceId';

	let { removed }: { removed: boolean } = $props();
	let collapsed = $state<string[]>([]);
	let editor = $state<HTMLDialogElement>();
	let editing = $state<string>();
	let name = $state('');
	let kind = $state<Kind>('workspace');
	let parent = $state('');
	let error = $state('');
	let busy = $state(false);

	const entries = $derived.by(() => {
		workspace.revision;
		return workspace.ready ? readDirectory(directoryDoc()) : [];
	});
	const live = $derived(entries.filter(e => !e.deleted));
	const trash = $derived(entries.filter(e => e.deleted));
	const folders = $derived(live.filter(e => e.kind === 'folder' && canMove(live, editing ?? '', e.id)));

	function path(entry: Entry) {
		let result = entry.name;
		while (entry.parent) {
			entry = live.find(e => e.id === entry.parent)!;
			result = entry.name + ' / ' + result;
		}
		return result;
	}

	function edit(type: Kind, entry?: Entry, container = '') {
		editing = entry?.id;
		name = entry?.name ?? '';
		parent = entry?.parent ?? container;
		kind = type;
		error = '';
		editor?.showModal();
	}

	function save(event: SubmitEvent) {
		event.preventDefault();
		try {
			const id = saveEntry(directoryDoc(), kind, name, parent, editing);
			if (!editing && kind === 'workspace') rememberNewWorkspace(id);
			collapsed = [];
			editor?.close();
		} catch (e) { error = String(e); }
	}

	function toggleTrash(entry: Entry) {
		error = '';
		if (!entry.deleted && !confirm(`Move “${entry.name}” to Trash? You can restore it later.`)) return;
		try { setDeleted(directoryDoc(), entry.id, !entry.deleted); }
		catch (e) { error = String(e); }
	}

	async function switchTo(id: string) {
		busy = true;
		error = '';
		try {
			const user = getDocumentUsername();
			await selectWorkspace(id);
			if (user && user === getDocumentUsername()) {
				initYjs(user, yjsUrl());
				await goto(appUrl('/'), { replaceState: true });
			}
		} catch (e) { error = String(e); }
		finally { busy = false; }
	}
</script>

<svelte:head><title>Workspaces · Lists &amp; Prices</title></svelte:head>

{#snippet branch(container: string)}
	<ul>
		{#each live.filter(e => e.parent === container) as entry (entry.id)}
			{@const folder = entry.kind === 'folder'}
			{@const closed = collapsed.includes(entry.id)}
			{@const active = entry.id === workspace.active}
			<li>
				<div class="row" class:active>
					{#if folder}
						<button class="label" aria-expanded={!closed} onclick={() => collapsed = closed ? collapsed.filter(id => id !== entry.id) : [...collapsed, entry.id]}>
							{closed ? '▸' : '▾'} 📁 {entry.name}
						</button>
						<button aria-label={'New workspace in ' + entry.name} onclick={() => edit('workspace', undefined, entry.id)}>+</button>
					{:else}
						<button class="label" disabled={busy} onclick={() => active ? goto(appUrl('/')) : switchTo(entry.id)}>
							<span aria-hidden="true">▤</span> {entry.name}
							{#if active}<small>✓ Active</small>{/if}
						</button>
					{/if}
					<button aria-label={'Edit ' + entry.name} onclick={() => edit(entry.kind, entry)}>Edit</button>
					{#if !active && entry.id !== DEFAULT}
						<button aria-label={'Delete ' + entry.name} onclick={() => toggleTrash(entry)}>Delete</button>
					{/if}
				</div>
				{#if folder && !closed}{@render branch(entry.id)}{/if}
			</li>
		{/each}
	</ul>
{/snippet}

<main>
	<div class="panel">
		<header>
			{#if !removed}<button onclick={() => goto(appUrl('/'))}>← Back</button>{/if}
			<h1>Workspaces</h1>
			<button disabled={syncState.syncing} onclick={() => syncNow()}>{syncState.syncing ? 'Syncing…' : 'Sync now'}</button>
		</header>
		{#if removed}<p role="alert">Your active workspace was moved to Trash. Restore it or open another workspace.</p>{/if}
		{#if workspace.error || error || syncState.error}<p role="alert">{workspace.error || error || syncState.error}</p>{/if}
		{#if workspace.ready}
			<div class="actions">
				<button class="primary" onclick={() => edit('workspace')}>+ New workspace</button>
				<button onclick={() => edit('folder')}>+ New folder</button>
			</div>
			<p>Open a workspace by selecting its name. Use Edit to rename or move it.</p>
			{@render branch('')}
			{#if trash.length}
				<details>
					<summary>Trash ({trash.length})</summary>
					{#each trash as entry (entry.id)}
						<div class="row"><span class="label">{entry.name}</span><button onclick={() => toggleTrash(entry)}>Restore</button></div>
					{/each}
				</details>
			{/if}
		{:else if !workspace.error}
			<p>Loading workspaces…</p>
		{/if}
	</div>
</main>

<dialog bind:this={editor} aria-labelledby="edit-title" onclose={() => error = ''}>
	<form onsubmit={save}>
		<h2 id="edit-title">{editing ? 'Edit' : 'New'} {kind}</h2>
		<label>Name <input required maxlength="150" bind:value={name} /></label>
		<label>Folder
			<select bind:value={parent}>
				<option value="">Root</option>
				{#each folders as folder (folder.id)}<option value={folder.id}>{path(folder)}</option>{/each}
			</select>
		</label>
		{#if error}<p role="alert">{error}</p>{/if}
		<div class="actions">
			<button type="button" onclick={() => editor?.close()}>Cancel</button>
			<button class="primary" disabled={!name.trim()}>{editing ? 'Save' : 'Create'}</button>
		</div>
	</form>
</dialog>

<style>
	main { height: 100dvh; overflow: auto; padding: 1rem; }
	.panel { max-width: 44rem; margin: auto; }
	header, .actions, .row { display: flex; align-items: center; gap: .4rem; }
	header { margin-bottom: 1.5rem; }
	h1, h2 { font-size: 1.2rem; margin: 0; flex: 1; }
	p, small { color: var(--text2); font-size: .9rem; }
	small { padding-left: .5rem; }
	ul { margin: 0; padding: 0; list-style: none; }
	li ul { margin-left: .8rem; padding-left: .4rem; border-left: 1px solid var(--border); }
	.row { border-bottom: 1px solid var(--border); padding: .35rem 0; min-width: 16rem; }
	.active { background: var(--bg2); }
	button, input, select { font: inherit; color: inherit; background: var(--bg2); border: 1px solid var(--border); border-radius: .5rem; padding: .55rem; min-height: 2.6rem; }
	button, summary { cursor: pointer; }
	button:hover { background: var(--bg3); }
	button:disabled { opacity: .6; }
	.label { flex: 1; background: transparent; text-align: left; border: none; overflow-wrap: anywhere; }
	.primary { background: #4f46e5; color: white; }
	.primary:hover { background: #4338ca; }
	details { margin-top: 2rem; }
	dialog { width: min(24rem, 94vw); background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: .8rem; }
	dialog::backdrop { background: #0008; }
	form, label { display: grid; gap: .6rem; min-width: 0; }
	form { gap: 1.2rem; }
	input, select { width: 100%; }
	form .actions { justify-content: end; }
	[role=alert] { color: var(--text); border-left: 3px solid #e87930; padding-left: .6rem; }
</style>
