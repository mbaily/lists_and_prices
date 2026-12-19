<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import Workspaces from '$lib/components/Workspaces.svelte';
	import { openDirectory, workspace, directoryDoc } from '$lib/yjsStore.svelte';
	import { yjsUrl } from '$lib/urls';
	import { auth, checkSession, logout } from '$lib/auth.svelte';
	import { initYjs, destroyYjs, getDocumentUsername, reconnectYjs, syncNow, idbSynced, localSaveState } from '$lib/yjsStore.svelte';
	import { reconcileSessionDocument } from '$lib/sessionDocument';
	import { reloadSettings } from '$lib/settings.svelte';
	import LoginScreen from '$lib/components/LoginScreen.svelte';
	import HomeScreen from '$lib/components/HomeScreen.svelte';
	import DokuWikiTokenDialog from '$lib/components/DokuWikiTokenDialog.svelte';
	import { dokuwikiUi } from '$lib/dokuwikiClient.svelte';

	$effect(() => {
		if (auth.username && idbSynced.done) untrack(() => openDirectory(yjsUrl()));
	});

	const removed = $derived.by(() => {
		workspace.revision;
		return workspace.ready && workspace.active !== 'default' && directoryDoc().getMap('trash').get(workspace.active) === true;
	});

	let ready = $state(false);
	let continueOffline = $state(false);
	let slowLoad = $state(false);
	const showLogin = $derived(!auth.username || (auth.needsLogin && !continueOffline));
	const loadingLocal = $derived(ready && !showLogin && !idbSynced.done && localSaveState.status !== 'error');

	$effect(() => {
		if (!loadingLocal) {
			slowLoad = false;
			return;
		}
		const timer = setTimeout(() => { slowLoad = true; }, 5000);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (!auth.needsLogin) continueOffline = false;
	});

	onMount(() => {
		const loadedUsername = auth.username;
		// Start restoring local data immediately, without waiting for the session check.
		if (auth.username) {
			reloadSettings();
			initYjs(auth.username, yjsUrl());
			ready = true;
		}

		checkSession().then((ok) => {
			reconcileSessionDocument(loadedUsername, ok, yjsUrl());
			ready = true;
		});

	});

	function handleLogin(username: string) {
		continueOffline = false;
		if (getDocumentUsername() === username) {
			// Reauthentication resumes the live document, including unsynced edits.
			reconnectYjs();
			void syncNow();
		} else {
			reloadSettings();
			initYjs(username, yjsUrl());
		}
	}

	async function handleLogout() {
		if (await logout()) {
			destroyYjs();
		} else {
			alert('Could not sign out. Your local data is still available. Check your connection and try again.');
		}
	}
</script>

<!-- Render the first complete local view, including pins, once IndexedDB is restored.
     Storage errors must still leave the app's settings and sync information accessible. -->
{#if ready && (showLogin || idbSynced.done || localSaveState.status === 'error')}
	{#if showLogin}
		<LoginScreen
			onLogin={handleLogin}
			onContinueOffline={auth.username ? () => { continueOffline = true; } : undefined}
		/>
	{:else}
		{#key auth.username}
			{#if page.url.searchParams.has('workspaces') || removed}
				<Workspaces {removed} />
			{:else}
				<HomeScreen onLogout={handleLogout} />
			{/if}
		{/key}
		{#if dokuwikiUi.tokenDialogOpen}<DokuWikiTokenDialog />{/if}
	{/if}
{:else}
	<div class="startup-message" role="status">
		<p>{ready ? 'Loading data from this device…' : 'Starting the app…'}</p>
		{#if slowLoad}
			<p class="startup-slow">Taking longer than expected. If Safari stalled while opening local storage, try reloading.</p>
			<button class="startup-reload" onclick={() => window.location.reload()}>Reload page</button>
		{/if}
	</div>
{/if}

<style>
	.startup-message {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.75rem;
		padding: 1.5rem;
		text-align: center;
		color: var(--text2);
	}
	.startup-message p {
		margin: 0;
	}
	.startup-slow {
		max-width: 22rem;
		font-size: 0.9rem;
	}
	.startup-reload {
		padding: 0.65rem 1.2rem;
		border: 1px solid var(--border);
		border-radius: 10px;
		background: var(--bg2);
		color: var(--text);
		font-size: 0.95rem;
		cursor: pointer;
	}
</style>
