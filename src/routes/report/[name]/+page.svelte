<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { yjsUrl } from '$lib/urls';
	import { page } from '$app/state';
	import { auth, checkSession } from '$lib/auth.svelte';
	import { initYjs, destroyYjs, idbSynced, localSaveState } from '$lib/yjsStore.svelte';
	import { reconcileSessionDocument } from '$lib/sessionDocument';
	import { reloadSettings } from '$lib/settings.svelte';
	import SmartFolderReportScreen from '$lib/components/SmartFolderReportScreen.svelte';

	const reportName = $derived(page.params.name ?? '');

	let ready = $state(false);
	let authed = $state(false);

	onMount(() => {
		const loadedUsername = auth.username;
		if (auth.username) {
			reloadSettings();
			initYjs(auth.username, yjsUrl());
			authed = true;
			ready = true;
		}

		checkSession().then((ok) => {
			const signedIn = reconcileSessionDocument(loadedUsername, ok, yjsUrl());
			authed = signedIn;
			ready = true;
		});
	});

	onDestroy(() => {
		// Only destroy if this tab owns the Yjs instance (not shared with main tab)
		// Each tab has its own module scope so this is safe.
		destroyYjs();
	});
</script>

<svelte:head>
	<title>📋 {reportName}</title>
	<meta name="viewport" content="width=device-width, initial-scale=1" />
</svelte:head>

{#if !ready || (authed && !idbSynced.done && localSaveState.status !== 'error')}
	<div class="splash">Loading…</div>
{:else if !authed}
	<div class="splash">Not signed in — please open the app and sign in first.</div>
{:else}
	{#key auth.username}
	<SmartFolderReportScreen {reportName} onBack={() => window.close()} />
	{/key}
{/if}

<style>
	.splash {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 100dvh;
		font-size: 1rem;
		color: #888;
		background: #000;
		font-family: ui-monospace, 'Cascadia Code', 'Fira Mono', monospace;
	}
</style>
