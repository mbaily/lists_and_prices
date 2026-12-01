<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { auth, checkSession } from '$lib/auth.svelte';
	import { initYjs, destroyYjs, idbSynced, localSaveState } from '$lib/yjsStore.svelte';
	import { reconcileSessionDocument } from '$lib/sessionDocument';
	import { reloadSettings } from '$lib/settings.svelte';
	import { yjsUrl } from '$lib/urls';
	import { DEFAULT_TRIP_STOP_RADIUS, TRIP_STOP_RADII } from '$lib/tripStopRadius';
	import { TRIP_STOPS_REPORT_TITLE } from '$lib/tripStopsReport';
	import NearbyErrandsScreen from '$lib/components/NearbyErrandsScreen.svelte';

	let ready = $state(false);
	let authed = $state(false);
	const radius = $derived(TRIP_STOP_RADII.find(km => km === Number(page.url.searchParams.get('radius'))) ?? DEFAULT_TRIP_STOP_RADIUS);

	onMount(() => {
		const loadedUsername = auth.username;
		if (loadedUsername) {
			reloadSettings();
			initYjs(loadedUsername, yjsUrl());
			authed = true;
			ready = true;
		}

		void checkSession().then(ok => {
			authed = reconcileSessionDocument(loadedUsername, ok, yjsUrl());
			ready = true;
		});
	});

	onDestroy(destroyYjs);
</script>

<svelte:head>
	<title>{TRIP_STOPS_REPORT_TITLE}</title>
	<meta name="viewport" content="width=device-width, initial-scale=1" />
</svelte:head>

{#if !ready || (authed && !idbSynced.done && localSaveState.status !== 'error')}
	<p class="splash" role="status">Loading…</p>
{:else if !authed}
	<p class="splash">Sign in to Lists to open this report.</p>
{:else}
	{#key auth.username}
		<NearbyErrandsScreen reportRadius={radius} onBack={() => window.close()} />
	{/key}
{/if}

<style>
	.splash { display: grid; place-content: center; margin: 0; min-height: 100dvh; background: #000; color: #aaa; font-family: ui-monospace, monospace; }
</style>
