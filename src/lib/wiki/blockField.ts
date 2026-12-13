import { inline, type Inline, type SelectionRange } from './inline';

// Only text nodes and our own spans enter the editing surface. In particular,
// pasted browser HTML and the viewer's interactive markup are never stored.
export function paint(node: HTMLElement, model: Inline) {
	const nodes = model.runs.map(run => {
		const span = document.createElement('span');
		span.textContent = run.text;
		span.className = run.marks.map(m => 'mark-' + m).join(' ');
		if (run.link) {
			span.dataset.link = String(run.start);
			span.title = run.link;
		}
		return span;
	});
	node.replaceChildren(...nodes);
}

export function fieldRange(node: HTMLElement): SelectionRange | null {
	const sel = window.getSelection();
	if (!sel?.rangeCount) return null;
	const range = sel.getRangeAt(0);
	if (!node.contains(range.commonAncestorContainer)) return null;
	const prefix = document.createRange();
	prefix.selectNodeContents(node);
	prefix.setEnd(range.startContainer, range.startOffset);
	const start = prefix.toString().length;
	return { start, end: start + range.toString().length };
}

export function selectRange(node: HTMLElement, selection: SelectionRange) {
	const range = document.createRange();
	range.selectNodeContents(node);
	range.collapse(false);
	const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
	let offset = 0;
	let found = false;
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		const end = offset + (n.textContent?.length ?? 0);
		if (!found && selection.start <= end) {
			range.setStart(n, selection.start - offset);
			found = true;
		}
		if (selection.end <= end) { range.setEnd(n, selection.end - offset); break; }
		offset = end;
	}
	const sel = window.getSelection();
	sel?.removeAllRanges();
	sel?.addRange(range);
}

export function renderField(node: HTMLElement, raw: string) {
	let model = inline(raw);
	paint(node, model);
	let composing = false;
	function begin() { composing = true; }
	function finish() { composing = false; }
	node.addEventListener('compositionstart', begin);
	node.addEventListener('compositionend', finish);
	return {
		update(next: string) {
			if (composing || next === model.raw) return;
			const saved = fieldRange(node);
			model = inline(next);
			// Leave native typing and composition alone when only text has changed.
			const spans = Array.from(node.childNodes);
			if (spans.length === model.runs.length && model.runs.every((run, i) => {
				const el = spans[i];
				return el instanceof HTMLSpanElement && el.textContent === run.text && !run.link &&
					!el.dataset.link && el.className === run.marks.map(m => 'mark-' + m).join(' ');
			})) return;
			paint(node, model);
			if (saved) selectRange(node, saved);
		},
		destroy() {
			node.removeEventListener('compositionstart', begin);
			node.removeEventListener('compositionend', finish);
		}
	};
}
