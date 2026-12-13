// All positions are UTF-16 offsets in the editor draft. Separators belong to
// neither neighbour, so an ordinary edit never rewrites the rest of the page.
export const types = {
	text: 'Text', blank: 'Blank line', h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3',
	ul: 'Bulleted list', ol: 'Numbered list', task: 'Task', table: 'Table', rule: 'Horizontal rule',
	code: 'Code block', source: 'Source'
};
export type Kind = keyof typeof types;
export type Field = { from: number; to: number; text: string };
export type Cell = Field & { delimiter: number; header: boolean; raw: string };
export type Block = Field & {
	kind: Kind; start: number; end: number; raw: string; depth: number; number: number;
	state?: string; language?: string; rows?: Cell[][];
};
export const list = (b: Block) => b.depth > 0;
export const heading = (kind: Kind) => /^h[123]$/.test(kind);
export const eol = (text: string) => text.match(/\r?\n/)?.[0] ?? '\n';
export const splice = (text: string, start: number, end: number, insert: string) =>
	text.slice(0, start) + insert + text.slice(end);

function tableRow(line: string, start: number): Cell[] | null {
	const cells: Cell[] = [];
	if (/\[\[[^\]]*[|^]|\(\(|<code/i.test(line)) return null;
	for (const match of line.matchAll(/([|^])([^|^]*)(?=[|^])/g)) {
		const raw = match[2];
		const text = raw.trim();
		if (!raw || text === ':::') return null;
		const delimiter = start + match.index!;
		const from = delimiter + 1 + (text ? raw.indexOf(text) : Math.floor(raw.length / 2));
		cells.push({ delimiter, header: match[1] === '^', raw, text, from, to: from + text.length });
	}
	return cells.length ? cells : null;
}

export function parseBlocks(source: string): Block[] {
	const lines = source.split(/\r?\n/);
	const starts: number[] = [];
	let offset = 0;
	for (const line of lines) {
		starts.push(offset);
		offset += line.length;
		offset += source[offset] === '\r' ? 2 : 1;
	}
	const blocks: Block[] = [];
	const numbers: number[] = [];
	const table = /^\s*[|^].*[|^]\s*$/;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i], start = starts[i];
		let from = start, to = start + line.length;
		let kind: Kind = line.trim() ? 'text' : 'blank';
		let depth = 0, state: string | undefined, language: string | undefined, rows: Cell[][] | undefined;
		const tag = line.match(/<(code|file)\b/i);
		const title = line.match(/^(\s*)(={2,6})([ \t]*)(.*?)([ \t]*)\2\s*$/);
		const task = line.match(/^(\s{2,})(?:\*\s+)?\[([ xXcC])\](?:\s+(.*))?$/);
		const bullet = line.match(/^(\s{2,})([*-])\s+(.*)$/);
		if (tag) {
			const close = new RegExp('</' + tag[1] + '>', 'i');
			while (!close.test(lines[i]) && i + 1 < lines.length) i++;
			const raw = source.slice(start, starts[i] + lines[i].length);
			const code = raw.match(/^(\s*<code(?:\s+([\w-]+))?>(?:\r?\n)?)([\s\S]*?)((?:\r?\n)?<\/code>\s*)$/i);
			if (code && !/<\/code>/i.test(code[3])) {
				kind = 'code';
				language = code[2] ?? '';
				from += code[1].length;
				to = from + code[3].length;
			} else kind = 'source';
		} else if (line.includes('((') && !line.slice(line.indexOf('((')).includes('))')) {
			while (i + 1 < lines.length && !lines[i].includes('))')) i++;
			kind = 'source';
		} else if (/^----+\s*$/.test(line)) kind = 'rule';
		else if (title && title[2].length >= 4) {
			kind = (['h1', 'h2', 'h3'] as const)[6 - title[2].length];
			from += title[1].length + title[2].length + title[3].length;
			to = from + title[4].length;
		} else if (table.test(line)) {
			const grid: Cell[][] = [];
			let valid = true;
			do {
				const row = tableRow(lines[i], starts[i]);
				if (!row || (grid.length && row.length !== grid[0].length)) valid = false;
				else grid.push(row);
				if (!table.test(lines[i + 1] ?? '')) break;
				i++;
			} while (true);
			kind = valid ? 'table' : 'source';
			if (valid) rows = grid;
		} else if (task || bullet) {
			const match = (task ?? bullet)!;
			kind = task ? 'task' : match[2] === '*' ? 'ul' : 'ol';
			depth = Math.floor(match[1].length / 2);
			state = task?.[2].toLowerCase();
			from = to - (match[3]?.length ?? 0);
		} else if (/^\s*(?:>+|~~|==|[|^])/.test(line)) kind = 'source';
		const end = starts[i] + lines[i].length;
		if (kind === 'source' || kind === 'table') to = end;
		numbers.length = depth + 1;
		numbers[depth] = kind === 'ol' ? (numbers[depth] ?? 0) + 1 : 0;
		blocks.push({ start, end, from, to, kind, state, depth, language, rows,
			number: numbers[depth], raw: source.slice(start, end), text: source.slice(from, to) });
	}
	return blocks;
}

export function template(kind: Kind, text = '', depth = 1, nl = '\n') {
	const pad = '  '.repeat(Math.max(1, depth));
	switch (kind) {
		case 'h1': case 'h2': case 'h3': {
			const marker = '='.repeat(7 - Number(kind[1]));
			return marker + ' ' + (text || 'Heading') + ' ' + marker;
		}
		case 'ul': return pad + '* ' + text;
		case 'ol': return pad + '- ' + text;
		case 'task': return pad + '[ ] ' + text;
		case 'rule': return '----';
		case 'table': return '^ Column 1 ^ Column 2 ^' + nl + '|  |  |';
		case 'code': return '<code>' + nl + text + nl + '</code>';
		default: return text;
	}
}

export function subtreeEnd(blocks: Block[], index: number) {
	const depth = blocks[index].depth;
	let last = index;
	if (depth) while (blocks[last + 1]?.depth > depth) last++;
	return last;
}

export function rearrange(source: string, blocks: Block[], index: number, action: 'up' | 'down' | 'duplicate' | 'delete' | 'indent' | 'outdent') {
	const b = blocks[index], last = subtreeEnd(blocks, index), end = blocks[last].end;
	const part = source.slice(b.start, end);
	const nl = eol(source);
	let text = source, at = b.start;
	if (action === 'delete') {
		if (blocks[last + 1]) text = splice(source, b.start, blocks[last + 1].start, '');
		else text = source.slice(0, blocks[index - 1]?.end ?? 0);
	} else if (action === 'duplicate') {
		const join = b.rows ? nl + nl : nl;
		text = splice(source, end, end, join + part);
		at = end + join.length;
	} else if (action === 'indent' || action === 'outdent') {
		if (!b.depth) return { text, at };
		const changed = action === 'indent' ? part.replace(/^(?=[^\r\n])/gm, '  ')
			: b.depth === 1 ? b.text + part.slice(b.raw.length) : part.replace(/^[ \t]{2}/gm, '');
		text = splice(source, b.start, end, changed);
	} else if (action === 'up' && index) {
		let prev = index - 1;
		while (prev && blocks[prev].depth > Math.max(1, b.depth)) prev--;
		if (b.depth > 1 && blocks[prev].depth < b.depth) return { text, at };
		at = blocks[prev].start;
		text = splice(source, at, end, part + source.slice(blocks[index - 1].end, b.start) + source.slice(at, blocks[index - 1].end));
	} else if (action === 'down' && blocks[last + 1]) {
		const next = blocks[last + 1];
		if (b.depth > 1 && next.depth < b.depth) return { text, at };
		const stop = blocks[subtreeEnd(blocks, last + 1)].end;
		text = splice(source, b.start, stop, source.slice(next.start, stop) + source.slice(end, next.start) + part);
		at = stop - part.length;
	}
	return { text, at: Math.min(at, text.length) };
}

export type TableAction = 'header' | 'add row' | 'add column' | 'delete row' | 'delete column' | 'row up' | 'row down' | 'column left' | 'column right';
export function changeTable(block: Block, row: number, col: number, action: TableAction) {
	const rows = block.rows!;
	const grid = rows.map(r => r.map(c => (c.header ? '^' : '|') + c.raw));
	const change = (a: string[], index: number, value: string) => {
		if (action.startsWith('add')) a.splice(index + 1, 0, value);
		else if (action.startsWith('delete')) { if (a.length > 1) a.splice(index, 1); }
		else {
			const to = index + (/up|left/.test(action) ? -1 : 1);
			if (a[to] !== undefined) [a[to], a[index]] = [a[index], a[to]];
		}
	};
	if (action === 'header') {
		const cell = rows[row][col];
		return splice(block.raw, cell.delimiter - block.start, cell.delimiter - block.start + 1, cell.header ? '|' : '^');
	}
	const original = block.raw.split(/\r?\n/);
	const lines = grid.map((cells, i) => {
		if (action.includes('column')) change(cells, col, cells[col][0] + '  ');
		return original[i].match(/^\s*/)?.[0] + cells.join('') + original[i].trimEnd().slice(-1) + original[i].slice(original[i].trimEnd().length);
	});
	if (action.includes('row')) change(lines, row, '|' + '  |'.repeat(grid[0].length));
	return lines.join(eol(block.raw));
}

// A textarea always exposes LF offsets, even for a page containing CRLF.
export function draftOffset(raw: string, pos: number) {
	let offset = pos;
	for (let i = raw.indexOf('\r\n'); i !== -1 && i < offset; i = raw.indexOf('\r\n', i + 2)) offset++;
	return offset;
}

export function textareaEdit(raw: string, value: string) {
	if (!raw.includes('\r\n')) return value;
	const normalized = raw.replace(/\r\n/g, '\n');
	let start = 0, tail = 0;
	const limit = Math.min(normalized.length, value.length);
	while (start < limit && normalized[start] === value[start]) start++;
	while (start + tail < limit && normalized[normalized.length - tail - 1] === value[value.length - tail - 1]) tail++;
	return splice(raw, draftOffset(raw, start), draftOffset(raw, normalized.length - tail),
		value.slice(start, value.length - tail).replace(/\n/g, eol(raw)));
}
