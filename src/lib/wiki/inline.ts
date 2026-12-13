// Render only known delimiters. The editable surface never supplies HTML to the wiki.
export const styles = {
	bold: ['**', '**'], italic: ['//', '//'], underline: ['__', '__'],
	strike: ['<del>', '</del>'], mono: ["''", "''"]
} as const;
export type Mark = keyof typeof styles;
export const marks = Object.keys(styles) as Mark[];
export type Run = { text: string; marks: Mark[]; from: number; start: number; link?: string };
export type SelectionRange = { start: number; end: number };
export type Inline = { runs: Run[]; text: string; raw: string };

export function inline(raw: string): Inline {
	const runs: Run[] = [];
	let text = '';
	function emit(value: string, from: number, active: Mark[], link?: string) {
		if (!value) return;
		runs.push({ text: value, from, start: text.length, marks: active, link });
		text += value;
	}
	function parse(segment: string, offset: number, active: Mark[]) {
		const pattern = /\[\[([^\]]+)\]\]|https?:\/\/[^\s]+|''(.+?)''|\*\*([^*]+)\*\*|__([^_]+)__|(?<!https?:)\/\/([^/]+)\/\/|<del>(.+?)<\/del>/gi;
		let pos = 0;
		for (const m of segment.matchAll(pattern)) {
			const index = m.index!;
			emit(segment.slice(pos, index), offset + pos, active);
			if (m[1]) {
				const divider = m[1].indexOf('|');
				emit(m[1].slice(divider + 1) || m[1], offset + index, active, m[0]);
			} else if (/^https?:/i.test(m[0])) emit(m[0], offset + index, active, m[0]);
			else if (m[2]) emit(m[2], offset + index + 2, [...active, 'mono']);
			else {
				const mark = m[3] ? 'bold' : m[4] ? 'underline' : m[5] ? 'italic' : 'strike';
				const inner = m[3] ?? m[4] ?? m[5] ?? m[6];
				if (active.includes(mark)) emit(m[0], offset + index, active);
				else parse(inner, offset + index + styles[mark][0].length, [...active, mark]);
			}
			pos = index + m[0].length;
		}
		emit(segment.slice(pos), offset + pos, active);
	}
	parse(raw, 0, []);
	return { raw, text, runs };
}

export function sourceAt(model: Inline, pos: number, end = false) {
	for (const r of model.runs) {
		const limit = r.start + r.text.length;
		if (pos < limit || (end && pos === limit)) {
			if (r.link) return r.from + (pos > r.start && end ? r.link.length : 0);
			return r.from + Math.max(0, pos - r.start);
		}
	}
	return model.raw.length;
}
export function visibleAt(model: Inline, pos: number) {
	for (const r of model.runs) {
		if (pos <= r.from) return r.start;
		if (pos < r.from + (r.link ?? r.text).length) return r.start + (r.link ? 0 : pos - r.from);
	}
	return model.text.length;
}

export function wordRange(text: string, selection: SelectionRange) {
	if (selection.start !== selection.end) return selection;
	for (const word of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) {
		const end = word.index + word.segment.length;
		if (word.isWordLike && selection.start >= word.index &&
			(selection.start < end || (selection.start === end && end === text.length)))
			return { start: word.index, end };
	}
	return selection;
}

type Piece = Pick<Run, 'text' | 'marks' | 'link'>;
function slice(model: Inline, start: number, end: number): Piece[] {
	const out: Piece[] = [];
	for (const r of model.runs) {
		const a = Math.max(0, start - r.start), b = Math.min(end - r.start, r.text.length);
		if (a >= b) continue;
		if (r.link && (a || b !== r.text.length)) throw Error('Tap the link to edit it, or use Edit source.');
		out.push({ ...r, text: r.text.slice(a, b) });
	}
	return out;
}

// Close and reopen only the changed levels when a selection crosses styles.
function encode(parts: Piece[]) {
	let active: Mark[] = [], raw = '';
	for (const part of [...parts, { text: '', marks: [], link: undefined }]) {
		let same = 0;
		while (same < active.length && active[same] === part.marks[same]) same++;
		for (let i = active.length - 1; i >= same; i--) raw += styles[active[i]][1];
		for (const mark of part.marks.slice(same)) raw += styles[mark][0];
		raw += part.link ?? part.text;
		active = part.marks;
	}
	return raw;
}

export function format(model: Inline, range: SelectionRange, mark: Mark) {
	const { start, end } = range;
	const selected = slice(model, start, end);
	if (selected.some(p => p.link || (mark !== 'mono' && p.marks.includes('mono'))))
		throw Error('Links and inline code are protected. Select ordinary text or use Edit source.');
	const remove = selected.every(p => p.marks.includes(mark));
	for (const p of selected) {
		if (remove) p.marks = p.marks.filter(v => v !== mark);
		else if (!p.marks.includes(mark)) p.marks = mark === 'mono' ? [...p.marks, mark] : [mark, ...p.marks];
	}
	const raw = encode([...slice(model, 0, start), ...selected, ...slice(model, end, Infinity)]);
	if (inline(raw).text !== model.text) throw Error('These delimiters overlap. Use Edit source to adjust the markup.');
	return raw;
}

export function replaceInline(model: Inline, range: SelectionRange, value: string, armed?: Mark[]) {
	const { start, end } = range;
	const before = slice(model, 0, start), after = slice(model, end, Infinity);
	const run = model.runs.find(r => r.start <= start && start < r.start + r.text.length);
	const previous = before.at(-1);
	const inherited = start !== end && run && !run.link ? run.marks : previous && !previous.link ? previous.marks : [];
	const parts: Piece[] = value ? [{ text: value, marks: armed ?? inherited }] : [];
	const raw = encode([...before, ...parts, ...after]);
	const prefix = encode([...before, ...parts]);
	return { raw, caret: inline(prefix).text.length };
}

export function splitInline(model: Inline, { start, end }: SelectionRange) {
	return [encode(slice(model, 0, start)), encode(slice(model, end, Infinity))];
}
