<script lang="ts">
	import { onMount } from 'svelte';
	import { registerSW } from 'virtual:pwa-register';
	import { applyTheme, applyItemSpacing } from '$lib/settings.svelte';
	import { watchBrowserStorage } from '$lib/browserStorage.svelte';
	import { idbSynced, localSaveState, reconnectYjs, refreshSyncPreference, saveLocalData } from '$lib/yjsStore.svelte';
	import '../app.css';

	let { children } = $props();
	let mounted = $state(false);
	let stopStorage: (() => void) | null = null;

	function startStorageWatch() {
		if (!mounted || stopStorage) return;
		stopStorage = watchBrowserStorage();
	}

	// Defer navigator.storage / caches probes until local IndexedDB finishes
	// opening so WebKit's storage daemon doesn't contend during cold start.
	$effect(() => {
		if (mounted && (idbSynced.done || localSaveState.status === 'error')) {
			startStorageWatch();
		}
	});

	onMount(() => {
		mounted = true;
		document.getElementById('startup-loading')?.remove();
		registerSW({ immediate: true });
		applyTheme();
		applyItemSpacing();
		// @ts-expect-error injected by Vite
		window.APP_VERSIONS = { svelte: __SVELTE_VERSION__, yjs: __YJS_VERSION__ };
		const storageTimer = setTimeout(startStorageWatch, 1500);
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
			mounted = false;
			clearTimeout(storageTimer);
			stopStorage?.();
			stopStorage = null;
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

