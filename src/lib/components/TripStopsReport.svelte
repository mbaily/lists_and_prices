<script lang="ts">
	import { settings } from '$lib/settings.svelte';
	import { docState } from '$lib/yjsStore.svelte';
	import { readNearbyDontGroupTasks } from '$lib/data';
	import type { DayPlan } from '$lib/dayStops';
	import {
		TRIP_STOPS_REPORT_TITLE,
		TRIP_STOPS_EMPTY_MESSAGE,
		tripStopsReportLines,
		formatTripStopsReportText,
		renderTripStopsSnapshotItems
	} from '$lib/tripStopsReport';
	import TripStopsReportLines from './TripStopsReportLines.svelte';
	import tripStopsReportCss from '$lib/tripStopsReport.css?raw';

	let { plan, loading, errors, onBack }: {
		plan: DayPlan;
		loading: boolean;
		errors: string[];
		onBack: () => void;
	} = $props();

	const groupInherited = $derived.by(() => { void docState.version; return !readNearbyDontGroupTasks(); });
	const rows = $derived(tripStopsReportLines(plan, groupInherited));
	let onePerLine = $state(false);
	let copyStatus = $state<'idle' | 'copied' | 'error'>('idle');

	async function copyReport() {
		try {
			await navigator.clipboard.writeText(formatTripStopsReportText(rows, onePerLine));
			copyStatus = 'copied';
		} catch {
			copyStatus = 'error';
		}
	}

	function escapeHtml(value: string): string {
		return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
	}

	function openSnapshot() {
		const lines = renderTripStopsSnapshotItems(rows, onePerLine);
		const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TRIP_STOPS_REPORT_TITLE}</title>
<style>
body { background: #000; color: #fff; font: ${settings.reportFontSize}px/1.6 ui-monospace, monospace; margin: 0; padding: 1rem 4px; }
h1 { color: #cba6f7; font-size: 1.15em; }
.trip-report-meta { color: #aaa; }
${tripStopsReportCss}
</style>
</head>
<body>
<h1>${TRIP_STOPS_REPORT_TITLE}</h1>
<p class="trip-report-meta">Generated ${escapeHtml(new Date().toLocaleString())}</p>
<main>${lines ? `<ul class="trip-stop-lines">${lines}</ul>` : `<p>${TRIP_STOPS_EMPTY_MESSAGE}</p>`}</main>
</body>
</html>`;
		const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
		const link = document.createElement('a');
		link.href = url;
		link.target = '_blank';
		link.rel = 'noopener noreferrer';
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
	}
</script>

<div class="trip-report" style:--report-font-size="{settings.reportFontSize}px">
	<header>
		<button type="button" onclick={onBack} aria-label="Close report">←</button>
		<h1>{TRIP_STOPS_REPORT_TITLE}</h1>
		<label class="one-per-line-toggle" title="Show each errand on its own line">
			<input
				type="checkbox"
				bind:checked={onePerLine}
				onchange={() => { copyStatus = 'idle'; }}
				title="Show each errand on its own line"
				aria-label="Show each errand on its own line"
			/>
		</label>
		<button type="button" onclick={copyReport} disabled={loading}>{copyStatus === 'copied' ? 'Copied' : 'Copy as text'}</button>
		<button type="button" onclick={openSnapshot} disabled={loading}>Open HTML snapshot</button>
	</header>
	<main>
		{#if copyStatus === 'error'}<p role="alert">Could not copy the report.</p>{/if}
		<TripStopsReportLines {plan} {loading} {errors} {groupInherited} {onePerLine} />
	</main>
</div>

<style>
	.trip-report { display: flex; flex-direction: column; height: 100dvh; background: #000; color: #fff; font: var(--report-font-size, 14px)/1.6 ui-monospace, monospace; }
	header { flex-shrink: 0; display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; padding: 0.65rem max(4px, env(safe-area-inset-right)) 0.65rem max(4px, env(safe-area-inset-left)); border-bottom: 1px solid #333; background: #000; }
	h1 { flex: 1; margin: 0; color: #cba6f7; font-size: 1.15em; }
	.one-per-line-toggle { display: inline-flex; align-items: center; justify-content: center; border: 1px solid #585b70; border-radius: 6px; padding: 0.3rem 0.45rem; cursor: pointer; }
	.one-per-line-toggle input { margin: 0; width: 1rem; height: 1rem; accent-color: #cba6f7; cursor: pointer; }
	button { color: #cba6f7; background: transparent; border: 1px solid #585b70; border-radius: 6px; padding: 0.3rem 0.55rem; cursor: pointer; }
	button:disabled { opacity: 0.6; cursor: default; }
	main { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 1rem max(4px, env(safe-area-inset-right)) 2rem max(4px, env(safe-area-inset-left)); }
</style>
