<script lang="ts">
	import { appUrl } from '$lib/urls';
	import { docState } from '$lib/yjsStore.svelte';
	import { readNearbyDontGroupTasks } from '$lib/data';
	import type { DayPlan } from '$lib/dayStops';
	import { TRIP_STOPS_EMPTY_MESSAGE, tripStopsReportLines } from '$lib/tripStopsReport';
	import '$lib/tripStopsReport.css';

	let { plan, loading, errors, groupInherited }: { plan: DayPlan; loading: boolean; errors: string[]; groupInherited?: boolean } = $props();
	const effectiveGroupInherited = $derived.by(() => {
		if (groupInherited !== undefined) return groupInherited;
		void docState.version;
		return !readNearbyDontGroupTasks();
	});
	const rows = $derived(tripStopsReportLines(plan, effectiveGroupInherited));
</script>

{#if loading}<p role="status">Loading included errands…</p>{/if}
{#each errors as error}<p role="alert">{error}</p>{/each}
{#if rows.length}
	<ul class="trip-stop-lines">
		{#each rows as row}
			<li class="trip-stop-line">
				<strong>{row.name}</strong><span class="trip-stop-separator" aria-hidden="true">{' • '}</span><span class="trip-stop-count" aria-label={`${row.count} ${row.count === 1 ? 'errand' : 'errands'}`}>{row.count}</span>{#each row.errands as errand}<span class="trip-stop-separator" aria-hidden="true">{' • '}</span><a href={appUrl(`/#i/${encodeURIComponent(errand.itemId)}`)} target="_blank" rel="noopener noreferrer">{errand.name}</a>{/each}
			</li>
		{/each}
	</ul>
{:else if !loading}
	<p>{TRIP_STOPS_EMPTY_MESSAGE}</p>
{/if}
