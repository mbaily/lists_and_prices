<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { parseBlocks, types, list, heading, template, subtreeEnd, rearrange, changeTable, splice, eol, draftOffset, textareaEdit,
		type Kind, type Field, type TableAction } from '$lib/wiki/blocks';
	import { inline, marks, wordRange, format, replaceInline, splitInline, sourceAt, visibleAt,
		type Mark, type SelectionRange } from '$lib/wiki/inline';
	import { fieldRange, selectRange, renderField, paint } from '$lib/wiki/blockField';

	let { content, cursor = $bindable(), change, openLink, save, focusChanged }: {
		content: string;
		cursor: SelectionRange;
		change: (text: string, start: number, end?: number, typing?: boolean) => void;
		openLink: () => void;
		save: () => void;
		focusChanged: (focused: boolean) => void;
	} = $props();

	// The parser trims structural padding. While typing, keep a trailing space
	// inside the field so the next word cannot change a cell's alignment.
	let working = $state.raw<{ draft: string; field: Field }>();
	const blocks = $derived.by(() => {
		const parsed = parseBlocks(content);
		if (working?.draft === content) {
			const active = working.field;
			const b = parsed.find(b => b.start <= active.from && active.to <= b.end);
			const target = b?.rows ? b.rows.flat().find(c =>
				c.delimiter < active.from && active.to <= c.delimiter + c.raw.length + 1) : b;
			if (target && target.text.trim() === active.text.trim()) Object.assign(target, active);
		}
		return parsed;
	});
	const nl = $derived(eol(content));
	let index = $state(0), row = $state(0), col = $state(0);
	const current = $derived(blocks[Math.min(index, blocks.length - 1)]);
	const cell = $derived(current.rows?.[row]?.[col]);
	const field = $derived<Field>(cell ?? current);
	const model = $derived(inline(field.text));
	const editable = $derived(!['source', 'rule', 'code'].includes(current.kind));
	let selection = $state<SelectionRange>({ start: 0, end: 0 });
	let armed = $state<Mark[] | undefined>();
	let container: HTMLDivElement;
	let dialog = $state<HTMLDialogElement>()!;
	let sheet = $state<'insert' | 'convert' | 'actions' | 'styles' | 'table' | 'raw' | 'link' | 'language'>('actions');
	let placement = $state<'above' | 'below' | 'last'>('below');
	let buffer = $state('');
	let linkLabel = $state('');
	let linkRange = $state<SelectionRange>({ start: 0, end: 0 });
	let message = $state('');
	let rowView = $state(false);
	const choices = Object.keys(types).filter(k => k !== 'source') as Kind[];
	const symbols = { text: '¶', blank: '↵', h1: 'H1', h2: 'H2', h3: 'H3', ul: '•', ol: '1.', task: '☑', table: '⊞', rule: '—', code: '</>', source: '[ ]' };
	const labels = { bold: 'Bold', italic: 'Italic', underline: 'Underline', strike: 'Strikethrough', mono: 'Monospace' };
	const icons = { bold: 'B', italic: 'I', underline: 'U', strike: 'S', mono: '</>' };
	const titles = { insert: 'Add a block', convert: 'Change block type', actions: 'Block actions', styles: 'Format whole block',
		table: 'Table options', raw: 'Edit source', link: 'Edit link', language: 'Code language' };
	const tableActions: TableAction[] = ['header', 'add row', 'add column', 'row up', 'row down', 'column left', 'column right', 'delete row', 'delete column'];

	function activate(i: number, r = 0, c = 0) {
		if (i !== index || r !== row || c !== col) {
			armed = undefined;
			message = '';
			selection = { start: 0, end: 0 };
			const dest = blocks[i].rows?.[r]?.[c] ?? blocks[i];
			cursor = { start: dest.from, end: dest.from };
		}
		index = i; row = r; col = c;
	}

	function locate(position: number) {
		const i = blocks.findIndex(b => b.end >= position);
		const b = blocks[i < 0 ? blocks.length - 1 : i];
		const grid = b.rows;
		const found = grid?.flat().find(v => v.to >= position) ?? grid?.at(-1)?.at(-1);
		const r = found && grid ? grid.findIndex(line => line.includes(found)) : 0;
		activate(i < 0 ? blocks.length - 1 : i, r, found && grid ? grid[r].indexOf(found) : 0);
	}

	function activeNode() {
		return container?.querySelector<HTMLElement>(`[data-field="${index}-${row}-${col}"]`);
	}

	function remember(range: SelectionRange) {
		selection = range;
		const start = field.from + sourceAt(model, range.start);
		cursor = { start, end: range.start === range.end ? start : field.from + sourceAt(model, range.end, true) };
	}

	function trackSelection() {
		const el = activeNode();
		if (!el || document.activeElement !== el) return;
		if (el instanceof HTMLTextAreaElement) {
			cursor = { start: field.from + draftOffset(field.text, el.selectionStart), end: field.from + draftOffset(field.text, el.selectionEnd) };
			return;
		}
		const range = fieldRange(el);
		if (range && (range.start !== selection.start || range.end !== selection.end)) remember(range);
	}

	async function focus(range = selection) {
		await tick();
		const el = activeNode();
		if (!el) return;
		el.focus({ preventScroll: true });
		if (el instanceof HTMLTextAreaElement) el.setSelectionRange(range.start, range.end);
		else if (el.isContentEditable) {
			selectRange(el, range);
			remember(range);
		}
		el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	export async function restore(takeFocus = true) {
		const saved = cursor;
		await tick();
		locate(saved.start);
		armed = undefined;
		await tick();
		const map = (pos: number) => editable ? visibleAt(model, pos - field.from) : field.text.slice(0, Math.max(0, pos - field.from)).replace(/\r\n/g, '\n').length;
		selection = { start: map(saved.start), end: map(saved.end) };
		if (takeFocus) await focus(selection);
		else activeNode()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	onMount(() => {
		void restore(false);
		document.addEventListener('selectionchange', trackSelection);
		const reveal = () => {
			const el = activeNode();
			if (el && document.activeElement === el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		};
		const observer = new ResizeObserver(reveal);
		observer.observe(container);
		return () => {
			document.removeEventListener('selectionchange', trackSelection);
			observer.disconnect();
			focusChanged(false);
		};
	});

	function show(next: typeof sheet) {
		message = '';
		sheet = next;
		if (next === 'raw') buffer = current.raw;
		if (next === 'language') buffer = current.language ?? '';
		if (!dialog.open) dialog.showModal();
	}
	function close() {
		dialog.close();
		void focus();
	}
	function add(where: typeof placement) {
		placement = where;
		show('insert');
	}
	function fail(error: unknown) {
		message = error instanceof Error ? error.message : String(error);
	}

	function commit(text: string, start: number, end = start) {
		if (dialog.open) dialog.close();
		working = undefined;
		message = '';
		change(text, start, end);
		void restore();
	}

	function replaceBlock(raw: string) {
		commit(splice(content, current.start, current.end, raw), current.start);
	}

	function choose(kind: Kind) {
		const converting = sheet === 'convert';
		if (converting && kind === current.kind) { close(); return; }
		if (converting && current.state && current.state !== ' ' && !confirm('Remove the task state?')) return;
		const value = converting ? current.text : '';
		const raw = template(kind, value, converting ? current.depth : 1, nl);
		let at = current.start;
		let text: string;
		if (converting || (!content && kind !== 'blank') || (current.kind === 'blank' && kind !== 'blank' && placement === 'below')) {
			text = splice(content, at, current.end, raw);
		} else if (placement === 'above') {
			text = splice(content, at, at, raw + (kind === 'table' && current.rows ? nl + nl : nl));
		} else {
			const end = placement === 'last' ? content.length : blocks[subtreeEnd(blocks, index)].end;
			const join = (kind === 'table' && blocks.some(b => b.end === end && b.rows)) ? nl + nl : nl;
			at = end + join.length;
			text = splice(content, end, end, join + raw);
		}
		const first = parseBlocks(raw)[0];
		const inner = first.rows?.[0][0] ?? first;
		commit(text, at + inner.from, at + (!value && (heading(kind) || kind === 'table') ? inner.to : inner.from));
	}

	function move(action: Parameters<typeof rearrange>[3]) {
		if (action === 'outdent' && current.depth === 1 && current.state && current.state !== ' ' && !confirm('Remove the task state?')) return;
		const result = rearrange(content, blocks, index, action);
		if (result.text === content && action !== 'duplicate') { message = 'No sibling in that direction. Try changing the indentation.'; return; }
		commit(result.text, result.at);
	}

	function taskState(i: number, cancel = false) {
		const b = blocks[i];
		const state = cancel ? (b.state === 'c' ? ' ' : 'c') : b.state === ' ' ? 'x' : ' ';
		const at = b.start + b.raw.indexOf('[') + 1;
		if (dialog.open) dialog.close();
		activate(i);
		change(splice(content, at, at + 1, state), b.from);
	}

	function update(raw: string, range: SelectionRange, typing = false) {
		if (cell && (/[|^\r\n]/.test(raw) || raw.trim() === ':::')) throw Error('That would split or merge cells. Use Edit source for special table syntax.');
		const parsed = inline(raw);
		let replacement = raw;
		if (cell && !raw && cell.raw === cell.text) replacement = '  ';
		if (current.kind === 'task' && raw && /\]$/.test(content.slice(current.start, field.from))) replacement = ' ' + raw;
		const draft = splice(content, field.from, field.to, replacement);
		const from = field.from + (replacement === '  ' && !raw ? 1 : replacement.length - raw.length);
		const start = from + sourceAt(parsed, range.start);
		const end = range.start === range.end ? start : from + sourceAt(parsed, range.end, true);
		working = { draft, field: { from, to: from + raw.length, text: raw } };
		change(draft, start, end, typing);
		selection = range;
		message = '';
	}

	function enter(range: SelectionRange) {
		if (cell) { stepCell(1); return; }
		if (list(current) && !current.text.trim()) { move('outdent'); return; }
		try {
			const [left, right] = splitInline(model, range);
			const prefix = current.raw.slice(0, current.from - current.start);
			const suffix = current.raw.slice(current.to - current.start);
			const next = list(current) ? template(current.kind, right, current.depth) : right;
			const first = heading(current.kind) && !left ? '' : prefix + left + suffix;
			const raw = first + nl + next;
			commit(splice(content, current.start, current.end, raw), current.start + first.length + nl.length + next.length - right.length);
		} catch (error) { fail(error); }
	}

	function backspace() {
		if (list(current)) { move('outdent'); return; }
		if (heading(current.kind)) { replaceBlock(current.text); return; }
		const prev = blocks[index - 1];
		if (!prev || cell) return;
		if (current.kind === 'blank') { commit(splice(content, prev.end, current.end, ''), prev.to); return; }
		if (prev.kind === 'blank' || prev.kind === 'text' || list(prev)) {
			commit(splice(content, prev.to, current.start, ''), prev.to);
		}
	}

	function before(e: InputEvent, el: HTMLElement) {
		if (e.isComposing) return;
		const range = fieldRange(el) ?? selection;
		remember(range);
		if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
			e.preventDefault(); enter(range);
		} else if (e.inputType === 'deleteContentBackward' && range.start === 0 && !range.end) {
			e.preventDefault(); backspace();
		} else if (e.inputType.startsWith('format')) e.preventDefault();
	}

	function input(el: HTMLElement) {
		const value = el.textContent ?? '';
		if (value === model.text) return;
		if (value.includes('\n') && cell) {
			paint(el, model);
			selectRange(el, selection);
			message = 'Use Next cell to continue the table.';
			return;
		}
		const old = model.text;
		let start = 0, tail = 0;
		const caret = fieldRange(el)?.start ?? value.length;
		while (start < caret && start < old.length && old[start] === value[start]) start++;
		while (tail < Math.min(old.length, value.length) - start && old[old.length - tail - 1] === value[value.length - tail - 1]) tail++;
		try {
			const edit = replaceInline(model, { start, end: old.length - tail }, value.slice(start, value.length - tail), armed);
			update(edit.raw, { start: edit.caret, end: edit.caret }, true);
			if (edit.caret !== caret) void focus(selection);
		} catch (error) {
			paint(el, model);
			selectRange(el, selection);
			fail(error);
		}
	}

	export function insert(text: string) {
		try {
			if (!text) return;
			const edit = replaceInline(model, selection, text);
			if (/\r?\n/.test(text) && !cell) {
				commit(splice(content, field.from, field.to, edit.raw), field.from + edit.raw.length);
			} else {
				update(edit.raw, { start: edit.caret, end: edit.caret });
				void focus();
			}
		} catch (error) { fail(error); }
	}

	const target = $derived(wordRange(model.text, selection));
	function pressed(mark: Mark) {
		if (armed) return armed.includes(mark);
		const selected = model.runs.filter(run => run.start < target.end && run.start + run.text.length > target.start);
		return selected.length > 0 && selected.every(run => run.marks.includes(mark));
	}
	function style(mark: Mark, whole = false) {
		const range = whole ? { start: 0, end: model.text.length } : target;
		try {
			if (range.start === range.end || (!whole && armed)) {
				const old = armed ?? [];
				armed = old.includes(mark) ? old.filter(m => m !== mark) : mark === 'mono' ? [mark] : [...old.filter(m => m !== 'mono'), mark];
				// An empty array explicitly ends a styled typing run.
			} else update(format(model, range, mark), range);
			close();
		} catch (error) { fail(error); }
	}

	function keydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) armed = undefined;
		if (e.altKey && list(current) && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
			e.preventDefault(); move(e.key === 'ArrowLeft' ? 'outdent' : 'indent'); return;
		}
		if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
			const run = model.runs.find(r => r.link && selection.start >= r.start && selection.start < r.start + r.text.length);
			if (run && e.altKey) { e.preventDefault(); openInlineLink(run.start); return; }
		}
		if (!e.ctrlKey && !e.metaKey) return;
		const key = e.key.toLowerCase();
		if (key === 's' || key === 'enter') { e.preventDefault(); save(); }
		if (key === 'k') { e.preventDefault(); openLink(); }
		const mark = ({ b: 'bold', i: 'italic', u: 'underline' } as const)[key as 'b' | 'i' | 'u'];
		if (mark) { e.preventDefault(); style(mark); }
	}

	function editLink(e: MouseEvent) {
		armed = undefined;
		trackSelection();
		const start = (e.target as HTMLElement).dataset.link;
		if (start !== undefined) openInlineLink(Number(start));
	}
	function openInlineLink(start: number) {
		const run = model.runs.find(r => r.start === start);
		if (!run?.link) return;
		const parts = run.link.startsWith('[[') ? run.link.slice(2, -2).split('|') : [run.link];
		buffer = parts.shift()!;
		linkLabel = parts.join('|');
		linkRange = { start: run.start, end: run.start + run.text.length };
		show('link');
	}

	function applySheet() {
		if (sheet === 'raw') {
			if (buffer === current.raw.replace(/\r\n/g, '\n')) close();
			else replaceBlock(buffer.replace(/\r?\n/g, nl));
			return;
		}
		if (sheet === 'language') {
			if (!/^[\w-]*$/.test(buffer)) { message = 'Use letters, numbers, underscores or hyphens.'; return; }
			replaceBlock(current.raw.replace(/<code(?:\s+[\w-]+)?>/i, buffer ? '<code ' + buffer + '>' : '<code>'));
			return;
		}
		if (!buffer.trim() || /[\]|\n]/.test(buffer) || /[\]\n]/.test(linkLabel)) { message = 'Enter a valid link target and label.'; return; }
		try {
			const edit = replaceInline(model, linkRange, '[[' + buffer.trim() + (linkLabel ? '|' + linkLabel : '') + ']]');
			update(edit.raw, { start: edit.caret, end: edit.caret });
			close();
		} catch (error) { fail(error); }
	}

	function stepCell(dir: number) {
		const grid = current.rows!;
		const width = grid[0].length;
		const pos = Math.max(0, Math.min(grid.length * width - 1, row * width + col + dir));
		activate(index, Math.floor(pos / width), pos % width);
		void focus({ start: 0, end: model.text.length });
	}
	function tableAction(action: TableAction) {
		if (action.startsWith('delete') && !confirm('Delete this ' + action.slice(7) + ' and its contents?')) return;
		const raw = changeTable(current, row, col, action);
		const grid = parseBlocks(raw)[0].rows!;
		const r = Math.min(grid.length - 1, Math.max(0, row + (action === 'row up' ? -1 : /^(add row|row down)$/.test(action) ? 1 : 0)));
		const c = Math.min(grid[0].length - 1, Math.max(0, col + (action === 'column left' ? -1 : /^(add column|column right)$/.test(action) ? 1 : 0)));
		commit(splice(content, current.start, current.end, raw), current.start + grid[r][c].from);
	}
</script>

{#snippet editor(f: Field, i: number, r = 0, c = 0)}
	<div class="field" data-field="{i}-{r}-{c}" contenteditable="plaintext-only" role="textbox" tabindex="0"
		aria-label={blocks[i].rows ? `Row ${r + 1}, column ${c + 1}` : types[blocks[i].kind] + ' ' + (i + 1)}
		onkeyup={trackSelection}
		onpointerup={() => requestAnimationFrame(trackSelection)}
		data-hint={blocks[i].kind === 'blank' ? 'Type or add a block' : types[blocks[i].kind]}
		use:renderField={f.text}
		onfocus={() => {
			activate(i, r, c);
			focusChanged(true);
		}}
		onblur={() => focusChanged(false)}
		onkeydown={keydown}
		onclick={editLink}
		onbeforeinput={e => before(e, e.currentTarget)}
		oninput={e => { if (!(e instanceof InputEvent && e.isComposing)) input(e.currentTarget); }}
		oncompositionend={e => input(e.currentTarget)}
		onpaste={e => {
			e.preventDefault();
			trackSelection();
			insert(e.clipboardData?.getData('text/plain') ?? '');
		}}
	></div>
{/snippet}

{#snippet styleButton(mark: Mark, whole = false)}
	<button class="style" class:chosen={pressed(mark)} aria-pressed={pressed(mark)} aria-label={labels[mark]}
		title={labels[mark]} onclick={() => style(mark, whole)}>
		<span class={'mark-' + mark}>{icons[mark]}</span>
	</button>
{/snippet}

<div class="paper" bind:this={container} aria-label="Wiki blocks" role="group">
	{#each blocks as block, i}
		<div class="block" class:active={i === index} class:cancelled={block.state === 'c'} class:done={block.state === 'x'}
			data-kind={block.kind} style:--level={Math.min(6, Math.max(0, block.depth - 1))}>
			{#if block.kind === 'rule'}
				<button class="rule" data-field="{i}-0-0" aria-label="Horizontal rule" onclick={() => { activate(i); show('actions'); }}><hr /></button>
			{:else if block.kind === 'code'}
				<div class="code">
					<button onclick={() => { activate(i); show('language'); }}>Code · {block.language || 'Set language'} ▾</button>
					<textarea data-field="{i}-0-0" aria-label="Code block" {...{ autocorrect: 'off' }} autocapitalize="off" spellcheck="false"
						rows={Math.min(12, Math.max(3, block.text.split('\n').length))}
						value={block.text} onfocus={() => { activate(i); focusChanged(true); }} onblur={() => focusChanged(false)}
						oninput={e => {
							const el = e.currentTarget;
							if (/<\/code>/i.test(el.value)) { message = 'Use Edit source to change closing tags.'; el.value = block.text; return; }
							const body = textareaEdit(block.text, el.value);
							change(splice(content, block.from, block.to, body), block.from + draftOffset(body, el.selectionStart), block.from + draftOffset(body, el.selectionEnd), true);
						}}></textarea>
				</div>
			{:else if block.kind === 'source'}
				<button class="raw" data-field="{i}-0-0" onclick={() => { activate(i); show('raw'); }}>
					<strong>Source · Edit markup</strong><small>Advanced or incomplete syntax</small>
					<code>{block.raw}</code>
				</button>
			{:else if block.rows}
				<div class="grid-wrap">
					{#if i === index && rowView}
						<div class="form-row">
							<strong>Row {row + 1} of {block.rows.length}</strong>
							{#each block.rows[row] ?? [] as item, c}
								<small>{block.rows[0][c].text || 'Column ' + (c + 1)}</small>
								{@render editor(item, i, row, c)}
							{/each}
						</div>
					{:else}
						<div class="table-scroll">
							<table aria-label="Editable wiki table">
								<tbody>
									{#each block.rows as line, r}
										<tr>
											{#each line as item, c}
												<td class:header={item.header} class:selected={i === index && row === r && col === c}>
													{@render editor(item, i, r, c)}
												</td>
											{/each}
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					{/if}
					{#if i === index}
						<div class="table-tools">
							<button onclick={() => stepCell(-1)} aria-label="Previous cell">←</button>
							<button onclick={() => stepCell(1)} aria-label="Next cell">→</button>
							<button onclick={() => { rowView = !rowView; void focus(); }}>{rowView ? 'Grid' : 'Row form'}</button>
							<button onclick={() => show('table')}>Table ▾</button>
						</div>
					{/if}
				</div>
			{:else}
				{#if block.kind === 'task'}
					<button class="task" aria-label={'Toggle task ' + (i + 1)} aria-pressed={block.state === 'x'} onclick={() => taskState(i)}>
						{block.state === 'c' ? '⊟' : block.state === 'x' ? '☑' : '☐'}
					</button>
				{:else if list(block)}
					<span class="marker">{block.kind === 'ul' ? '•' : block.number + '.'}</span>
				{/if}
				{@render editor(block, i)}
			{/if}
		</div>
	{/each}
	<button class="add-end" onclick={() => add('last')}>＋ Add a block</button>
</div>

{#if message && !dialog?.open}
	<div role="alert" class="notice">{message} <button onclick={() => show('raw')}>Edit source</button><button aria-label="Dismiss" onclick={() => message = ''}>×</button></div>
{/if}
<div class="dock" role="toolbar" tabindex="-1" aria-label="Block tools" onmousedown={e => e.preventDefault()}>
	<button class="plus" aria-label="Insert block" onclick={() => add('below')}>＋</button>
	<button class="type" aria-label={'Block type: ' + types[current.kind]} title={types[current.kind]}
		onclick={() => show(editable && !cell ? 'convert' : 'actions')}>{symbols[current.kind]} ▾</button>
	{#if list(current)}
		<button aria-label="Outdent" title="Outdent" onclick={() => move('outdent')}>⇤</button>
		<button aria-label="Indent" title="Indent" onclick={() => move('indent')}>⇥</button>
	{/if}
	{#if editable}
		{#each marks as mark}
			<div class:extra={mark === 'mono' || mark === 'strike'} class:compact={list(current) && mark !== 'bold'}>
				{@render styleButton(mark)}
			</div>
		{/each}
		<button class="link" class:compact={list(current)} aria-label="Insert link" onclick={openLink}>🔗</button>
	{/if}
	<button class="more" aria-label="Block actions" onclick={() => show('actions')}>•••</button>
</div>

<dialog bind:this={dialog} aria-label={titles[sheet]} oncancel={() => void focus()}>
	<div class="sheet-title"><strong>{titles[sheet]}</strong><button aria-label="Close block menu" onclick={close}>✕</button></div>
	{#if message}<p role="alert">{message}</p>{/if}
	{#if sheet === 'insert' || sheet === 'convert'}
		<div class="options">
			{#each choices as kind}
				{#if sheet === 'insert' || (!['rule','blank','table'].includes(kind) && !cell)}
					<button class:chosen={sheet === 'convert' && current.kind === kind} onclick={() => choose(kind)}>
						<b aria-hidden="true">{symbols[kind]}</b>{types[kind]}
					</button>
				{/if}
			{/each}
		</div>
	{:else if sheet === 'actions' || sheet === 'styles'}
		{#if editable}
			<div class="style-row">
				{#each marks as mark}{@render styleButton(mark, sheet === 'styles')}{/each}
				{#if sheet === 'actions'}<button aria-label="Insert link" onclick={() => { dialog.close(); openLink(); }}>🔗</button>{/if}
			</div>
		{/if}
		{#if sheet === 'actions'}
			<div class="options">
				{#if editable}<button onclick={() => show('styles')}>{cell ? 'Format cell' : 'Format whole block'}</button>{/if}
				{#if current.kind === 'task'}
					<button onclick={() => taskState(index, true)}>{current.state === 'c' ? 'Reopen task' : 'Cancel task'}</button>
				{/if}
				{#if cell}<button onclick={() => show('table')}>Table options</button>{/if}
				<button onclick={() => show('raw')}>Edit source</button>
				<button onclick={() => add('above')}>Insert above</button>
				<button onclick={() => add('below')}>Insert below</button>
				<button disabled={!index} onclick={() => move('up')}>Move up</button>
				<button disabled={subtreeEnd(blocks, index) === blocks.length - 1} onclick={() => move('down')}>Move down</button>
				<button onclick={() => move('duplicate')}>Duplicate</button>
				<button class="danger" onclick={() => move('delete')}>Delete{index !== subtreeEnd(blocks, index) ? ' subtree' : ''}</button>
			</div>
		{/if}
	{:else if sheet === 'table'}
		<div class="options">
			{#each tableActions as action}
				<button disabled={(action === 'delete column' && current.rows?.[0].length === 1) || (action === 'delete row' && current.rows?.length === 1)}
					onclick={() => tableAction(action)}>{action === 'header' ? 'Toggle header cell' : action[0].toUpperCase() + action.slice(1)}</button>
			{/each}
		</div>
	{:else}
		<form onsubmit={e => { e.preventDefault(); applySheet(); }}>
			{#if sheet === 'raw'}
				<textarea rows="8" aria-label="Block source" bind:value={buffer}></textarea>
			{:else}
				<label>{sheet === 'language' ? 'Language (optional)' : 'Target'}<input bind:value={buffer} /></label>
				{#if sheet === 'link'}<label>Label<input bind:value={linkLabel} /></label>{/if}
			{/if}
			<button class="apply">Apply</button>
		</form>
	{/if}
</dialog>

<style>
	button, input, textarea { color: inherit; font: inherit; font-size: 1rem; background: transparent; border: 0; }
	button { min-width: 44px; min-height: 44px; padding: 0 .45rem; border-radius: .55rem; cursor: pointer; touch-action: manipulation; }
	button:disabled { opacity: .45; }
	button:hover, button:active { background: var(--bg3); }
	button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
	.paper { overflow-y: auto; flex: 1; min-height: 0; padding: .65rem max(.45rem, calc((100% - 48rem)/2)) 4rem; scroll-padding: .75rem; }
	.block { display: flex; align-items: flex-start; margin-left: calc(var(--level) * 1rem); border-radius: .5rem; border-left: 3px solid transparent; }
	.active { background: color-mix(in srgb, var(--accent) 7%, var(--bg)); border-color: var(--accent); }
	.field { min-height: 44px; padding: .55rem .5rem; font-size: 1.05rem; line-height: 1.5; min-width: 0; flex: 1; white-space: pre-wrap; overflow-wrap: anywhere; outline: none; caret-color: var(--accent); }
	.field:empty:focus::before { content: attr(data-hint); color: var(--text2); font-size: 1rem; pointer-events: none; }
	[data-kind=h1] .field { font-size: 1.65rem; font-weight: 720; }
	[data-kind=h2] .field { font-size: 1.35rem; font-weight: 675; }
	[data-kind=h3] .field { font-size: 1.15rem; font-weight: 650; }
	.marker { min-width: 2.1rem; text-align: right; padding: .55rem .15rem; line-height: 1.5; font-size: 1.05rem; }
	.task { font-size: 1.45rem; color: var(--accent); }
	.done .field, .cancelled .field { color: var(--text2); }
	.cancelled .field { text-decoration: line-through; }
	.field :global(.mark-bold), .style .mark-bold { font-weight: 750; }
	.field :global(.mark-italic), .style .mark-italic { font-style: italic; }
	.field :global(.mark-underline), .style .mark-underline { text-decoration: underline; }
	.field :global(.mark-strike), .style .mark-strike { text-decoration: line-through; }
	.field :global(.mark-underline.mark-strike) { text-decoration: underline line-through; }
	.field :global(.mark-mono), .style .mark-mono { font-family: monospace; background: var(--bg3); border-radius: 3px; }
	.field :global([data-link]) { color: var(--accent); text-decoration: underline; cursor: pointer; }
	.add-end { margin: .7rem .15rem; color: var(--text2); }
	.raw, .code, .rule, .grid-wrap { width: 100%; min-width: 0; }
	.raw, .code { text-align: left; background: var(--bg2); padding: .5rem; margin: .2rem 0; overflow-wrap: anywhere; border-radius: .5rem; }
	.raw small { color: var(--text2); margin-left: .5rem; }
	code { display: block; white-space: pre-wrap; margin-top: .45rem; }
	textarea, input { width: 100%; background: var(--bg); padding: .55rem; border-radius: .4rem; border: 1px solid var(--border); }
	textarea { font-family: monospace; resize: vertical; tab-size: 2; }
	hr { border: none; border-top: 2px solid var(--border); }
	.table-scroll { overflow: auto; }
	table { border-collapse: collapse; min-width: 100%; }
	td { min-width: 8rem; border: 1px solid var(--border); }
	td.header { font-weight: bold; background: var(--bg3); }
	td.selected { outline: 2px solid var(--accent); outline-offset: -2px; }
	.form-row { padding: .5rem; }
	.form-row small { display: block; margin-top: .6rem; color: var(--text2); }
	.form-row .field { border-bottom: 1px solid var(--border); }
	.table-tools, .dock, .style-row, .sheet-title { display: flex; align-items: center; justify-content: space-between; }
	.dock { flex: none; padding: .2rem .2rem max(.2rem, env(safe-area-inset-bottom)); background: var(--bg2); border-top: 1px solid var(--border); justify-content: center; }
	.plus, .apply { background: #4f46e5; color: white; }
	.plus:hover, .apply:hover { background: #4338ca; }
	.type, .more { font-weight: 600; }
	.chosen { color: var(--accent); background: var(--bg3); }
	.notice { padding: .25rem .6rem; font-size: .9rem; background: var(--bg2); }
	.notice button { color: var(--accent); }
	dialog { position: fixed; top: auto; bottom: 0; margin: auto auto 0; padding: 0 .75rem max(1rem,env(safe-area-inset-bottom)); background: var(--bg); color: var(--text); width: min(100%,32rem); max-width: 100%; max-height: 80dvh; border: 1px solid var(--border); border-radius: 1rem 1rem 0 0; }
	dialog::backdrop { background: #0007; }
	.sheet-title { padding: .35rem 0; position: sticky; top: 0; background: var(--bg); }
	.options { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; }
	.options button { background: var(--bg2); display: flex; align-items: center; gap: .5rem; text-align: left; font-size: .92rem; }
	.options button:hover { background: var(--bg3); }
	.options b { color: var(--accent); min-width: 1.5rem; }
	.danger { color: #dc4545; }
	.style-row { margin-bottom: .6rem; }
	form { display: grid; gap: .7rem; }
	@media(max-width: 560px) { .compact { display: none; } }
	@media(max-width: 420px) { .extra { display: none; } }
	@media(max-width: 339px) { .link { display: none; } }
</style>
