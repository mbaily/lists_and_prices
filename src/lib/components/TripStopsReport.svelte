<script lang="ts">
	import { appUrl } from '$lib/urls';
	import { settings } from '$lib/settings.svelte';
	import type { DayPlan } from '$lib/dayStops';
	import { TRIP_STOPS_REPORT_TITLE, tripStopsReportLines } from '$lib/tripStopsReport';
	import '$lib/tripStopsReport.css';
	import tripStopsReportCss from '$lib/tripStopsReport.css?raw';

	let { plan, loading, errors, onBack }: {
		plan: DayPlan;
		loading: boolean;
		errors: string[];
		onBack: () => void;
	} = $props();

	const rows = $derived(tripStopsReportLines(plan));
	const emptyMessage = 'No trip stops or unassigned errands.';
	const separator = ' • ';
	let copyStatus = $state<'idle' | 'copied' | 'error'>('idle');

	async function copyReport() {
		const lines = rows.map(row => [row.name, row.count, ...row.errands.map(errand => errand.name)].join(separator));
		try {
			await navigator.clipboard.writeText([TRIP_STOPS_REPORT_TITLE, '', ...(lines.length ? lines : [emptyMessage])].join('\n'));
			copyStatus = 'copied';
		} catch {
			copyStatus = 'error';
		}
	}

	function escapeHtml(value: string): string {
		return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
	}

	function openSnapshot() {
		const dot = '<span class="trip-stop-separator"> • </span>';
		const lines = rows.map(row => {
			const errands = row.errands.map(errand => dot + escapeHtml(errand.name)).join('');
			return `<li class="trip-stop-line"><strong>${escapeHtml(row.name)}</strong>${dot}<span class="trip-stop-count">${row.count}</span>${errands}</li>`;
		}).join('');
		const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TRIP_STOPS_REPORT_TITLE}</title>
<style>
body { background: #000; color: #fff; font: ${settings.reportFontSize}px/1.6 ui-monospace, monospace; margin: 0; padding: 1.5rem 2rem; }
h1 { color: #cba6f7; font-size: 1.15em; }
.trip-report-meta { color: #aaa; }
${tripStopsReportCss}
</style>
</head>
<body>
<h1>${TRIP_STOPS_REPORT_TITLE}</h1>
<p class="trip-report-meta">Generated ${escapeHtml(new Date().toLocaleString())}</p>
<main>${lines ? `<ul class="trip-stop-lines">${lines}</ul>` : `<p>${emptyMessage}</p>`}</main>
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
		<button type="button" onclick={copyReport} disabled={loading}>{copyStatus === 'copied' ? 'Copied' : 'Copy as text'}</button>
		<button type="button" onclick={openSnapshot} disabled={loading}>Open HTML snapshot</button>
	</header>
	<main>
		{#if copyStatus === 'error'}<p role="alert">Could not copy the report.</p>{/if}
		{#if loading}<p role="status">Loading included errands…</p>{/if}
		{#each errors as error}<p role="alert">{error}</p>{/each}
		{#if rows.length}
			<ul class="trip-stop-lines">
				{#each rows as row}
					<li class="trip-stop-line">
						<strong>{row.name}</strong><span class="trip-stop-separator" aria-hidden="true">{separator}</span><span class="trip-stop-count" aria-label={`${row.count} ${row.count === 1 ? 'errand' : 'errands'}`}>{row.count}</span>{#each row.errands as errand}<span class="trip-stop-separator" aria-hidden="true">{separator}</span><a href={appUrl(`/#i/${encodeURIComponent(errand.itemId)}`)} target="_blank" rel="noopener noreferrer">{errand.name}</a>{/each}
					</li>
				{/each}
			</ul>
		{:else if !loading}
			<p>{emptyMessage}</p>
		{/if}
	</main>
</div>

<style>
	.trip-report { min-height: 100dvh; background: #000; color: #fff; font: var(--report-font-size, 14px)/1.6 ui-monospace, monospace; }
	header { position: sticky; top: 0; display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; padding: 0.75rem 1rem; border-bottom: 1px solid #333; background: #000; }
	h1 { flex: 1; margin: 0; color: #cba6f7; font-size: 1.15em; }
	button { color: #cba6f7; background: transparent; border: 1px solid #585b70; border-radius: 6px; padding: 0.3rem 0.55rem; cursor: pointer; }
	button:disabled { opacity: 0.6; cursor: default; }
	main { padding: 1.1rem 1.5rem 2rem; }
</style>
