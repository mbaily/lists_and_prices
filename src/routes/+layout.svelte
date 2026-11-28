<script lang="ts">
	import { onMount } from 'svelte';
	import { registerSW } from 'virtual:pwa-register';
	import { applyTheme, applyItemSpacing } from '$lib/settings.svelte';
	import { watchBrowserStorage } from '$lib/browserStorage.svelte';
	import { reconnectYjs, refreshSyncPreference, saveLocalData, cacheState } from '$lib/yjsStore.svelte';
	import InfoDialog from '$lib/components/InfoDialog.svelte';
	import '../app.css';

	let { children } = $props();

	function dismissCacheFailure() {
		cacheState.autoFailure = null;
		cacheState.autoFailureDismissed = true;
	}

	onMount(() => {
		document.getElementById('startup-loading')?.remove();
		registerSW({ immediate: true });
		applyTheme();
		applyItemSpacing();
		// @ts-expect-error injected by Vite
		window.APP_VERSIONS = { svelte: __SVELTE_VERSION__, yjs: __YJS_VERSION__ };
		const stopStorage = watchBrowserStorage();
		const visibility = () => {
			if (document.visibilityState === 'visible') reconnectYjs();
			else void saveLocalData();
		};
		const storage = (event: StorageEvent) => {
			if (event.key?.startsWith('pnl_sync:')) refreshSyncPreference();
		};
		window.addEventListener('online', reconnectYjs);
		window.addEventListener('storage', storage);
		document.addEventListener('visibilitychange', visibility);
		return () => {
			stopStorage();
			window.removeEventListener('online', reconnectYjs);
			window.removeEventListener('storage', storage);
			document.removeEventListener('visibilitychange', visibility);
		};
	});
</script>

<svelte:head>
	<meta name="mobile-web-app-capable" content="yes" />
	<meta name="apple-mobile-web-app-status-bar-style" content="default" />
	<meta name="apple-mobile-web-app-title" content="Lists" />
	<title>Lists &amp; Prices</title>
</svelte:head>

{@render children()}

{#if cacheState.autoFailure}
	<InfoDialog
		title="Automatic local cache tidy failed"
		rows={[
			{ label: 'Error', value: cacheState.autoFailure.message },
			{ label: 'Triggered by', value: cacheState.autoFailure.trigger === 'row-cap' ? 'Reaching 5000 stored updates (it retries after every save)' : 'Leaving the app' },
			{ label: 'Stored updates', value: String(cacheState.autoFailure.records) },
			{ label: 'Time', value: new Date(cacheState.autoFailure.at).toLocaleString() },
			{ label: 'Your data', value: 'Safe: nothing was changed. Please report this.' },
			{ label: 'This warning', value: 'Shown once until the app is reloaded' },
		]}
		onClose={dismissCacheFailure}
	/>
{/if}

