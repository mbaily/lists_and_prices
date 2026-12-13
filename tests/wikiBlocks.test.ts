import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftOffset, textareaEdit, parseBlocks, rearrange, template, changeTable, splice, subtreeEnd } from '../src/lib/wiki/blocks';
import { format, inline, marks, replaceInline, sourceAt, visibleAt, splitInline, wordRange } from '../src/lib/wiki/inline';
import { toggleWikiTask, getWikiSection, replaceWikiSection, renderDokuWiki } from '../src/lib/wiki/dokuwiki';

const caret = (start: number, end = start) => ({ start, end });

test('structured fields map back to the exact original source, including whitespace and trailing blank lines', () => {
	const raw = ['====== Top ======', '===== Two =====', '==== 三 ====', '', '', 'Normal 😃',
		'  *  a', '    - b', '    - c', '  * [C]  todo', '  [X] done', '  [ ]',
		'^ A ^ B ^', '|  aligned | 2  |', '------', '<code js>', '  * literal', '', '</code>',
		'~~NOTOC~~', '=== More ===', '== Even more ==', '  ', ''].join('\r\n');
	const blocks = parseBlocks(raw);
	assert.deepEqual(blocks.map(b => b.kind), ['h1', 'h2', 'h3', 'blank', 'blank', 'text', 'ul', 'ol',
		'ol', 'task', 'task', 'task', 'table', 'rule', 'code', 'source', 'source', 'source', 'blank', 'blank']);
	assert.deepEqual(blocks.slice(7, 9).map(b => b.number), [1, 2]);
	assert.equal(blocks[14].language, 'js');
	assert.equal(blocks[14].text, '  * literal\r\n');
	for (const b of blocks) {
		assert.equal(raw.slice(b.start, b.end), b.raw);
		for (const field of [b, ...b.rows?.flat() ?? []]) assert.equal(raw.slice(field.from, field.to), field.text);
	}
	const task = blocks[9];
	assert.equal(splice(raw, task.from, task.to, '**todo**'), raw.replace('todo', '**todo**'));
	assert.equal(blocks.map(b => b.raw).join('\r\n'), raw);
});

test('templates retain editable empty list rows and code bodies', () => {
	for (const kind of ['h1','h2','h3','ul','ol','task','rule','code','table','blank'] as const) {
		assert.equal(parseBlocks(template(kind))[0].kind, kind);
	}
	assert.equal(parseBlocks(template('code', 'one\n\ntwo'))[0].text, 'one\n\ntwo');
	assert.equal(parseBlocks(template('task', 'Hello', 3))[0].depth, 3);
	assert.equal(template('task', 'ok'), '  [ ] ok');
});

test('ambiguous syntax stays together as source', () => {
	for (const raw of ['| A || B |', '| ::: |', '| link [[a|b]] |', '| A |\n| A | B |',
		'<file>\n  [ ] a\n</file>', 'Note ((two\nlines))', '<code>\n  - a', '> quote', '~~TOC~~']) {
		const blocks = parseBlocks(raw);
		assert.equal(blocks.length, 1);
		assert.equal(blocks[0].kind, 'source');
		assert.equal(blocks[0].raw, raw);
	}
});

test('reordering, duplicating and deleting a parent include its descendants', () => {
	const nested = '  [x] Parent\r\n    * One\r\n      - Two';
	const raw = 'Before\r\n' + nested + '\r\n  - Another\r\nAfter';
	const blocks = parseBlocks(raw);
	assert.equal(subtreeEnd(blocks, 1), 3);
	assert.equal(rearrange(raw, blocks, 1, 'delete').text, 'Before\r\n  - Another\r\nAfter');
	assert.equal(rearrange(raw, blocks, 1, 'duplicate').text, raw.replace(nested, nested + '\r\n' + nested));
	const moved = rearrange(raw, blocks, 1, 'down');
	assert.equal(moved.text, 'Before\r\n  - Another\r\n' + nested + '\r\nAfter');
	assert.equal(rearrange(moved.text, parseBlocks(moved.text), 2, 'up').text, raw);
	const indented = rearrange(raw, blocks, 1, 'indent');
	assert.equal(indented.text, raw.replace(nested, '    [x] Parent\r\n      * One\r\n        - Two'));
	assert.equal(rearrange(indented.text, parseBlocks(indented.text), 1, 'outdent').text, raw);
	assert.equal(rearrange(raw, blocks, 1, 'up').text, nested + '\r\nBefore\r\n  - Another\r\nAfter');
});

test('table edits preserve cell padding, header markers and adjacent columns', () => {
	const table = parseBlocks('^ A ^ B ^\n|  x | y  |')[0];
	const cell = table.rows![1][0];
	assert.equal(splice(table.raw, cell.from, cell.to, 'z'), '^ A ^ B ^\n|  z | y  |');
	assert.equal(changeTable(table, 1, 0, 'column right'), '^ B ^ A ^\n| y  |  x |');
	assert.equal(changeTable(table, 1, 0, 'header'), '^ A ^ B ^\n^  x | y  |');
	assert.equal(changeTable(table, 1, 0, 'add row'), table.raw + '\n|  |  |');
	assert.equal(changeTable(table, 1, 0, 'row up'), '|  x | y  |\n^ A ^ B ^');
	assert.equal(changeTable(table, 1, 0, 'delete column'), '^ B ^\n| y  |');
	assert.equal(changeTable(table, 1, 0, 'add column'), '^ A ^  ^ B ^\n|  x |  | y  |');
	assert.equal(changeTable(table, 1, 0, 'delete row'), '^ A ^ B ^');
});

test('word formatting toggles each supported style and matches the viewer', () => {
	const text = 'Check passport today';
	const range = wordRange(text, caret(8));
	assert.deepEqual(range, caret(6, 14));
	const tags = { bold: 'strong', italic: 'em', underline: 'u', strike: 'del', mono: 'code' };
	for (const mark of marks) {
		const raw = format(inline(text), range, mark);
		assert.match(renderDokuWiki(raw), new RegExp('<' + tags[mark] + '[^>]*>passport</' + tags[mark] + '>'));
		const model = inline(raw);
		assert.equal(model.text, text);
		assert.equal(format(model, range, mark), text);
		for (let pos = 0; pos <= text.length; pos++) assert.equal(visibleAt(model, sourceAt(model, pos)), pos);
	}
	assert.deepEqual(wordRange('🥝 café!', caret(5)), caret(3, 7));
	assert.deepEqual(wordRange("don't go", caret(2)), caret(0, 5));
	assert.deepEqual(wordRange(text, caret(5)), caret(5));
	assert.deepEqual(wordRange(text, caret(0, 14)), caret(0, 14));
});

test('formatting fills mixed ranges, toggles nested marks and splits a formatted line', () => {
	const raw = format(inline('**one** two'), caret(0, 7), 'bold');
	assert.equal(raw, '**one two**');
	assert.deepEqual(splitInline(inline(raw), caret(3, 4)), ['**one**', '**two**']);
	const both = format(inline(raw), caret(0, 7), 'italic');
	assert.equal(format(inline(both), caret(0, 7), 'bold'), '//one two//');
	assert.equal(replaceInline(inline(raw), caret(4, 7), 'three').raw, '**one three**');
	assert.equal(replaceInline(inline(''), caret(0), 'a', ['bold']).raw, '**a**');
	assert.equal(replaceInline(inline('**a**'), caret(1), 'b', ['bold']).raw, '**ab**');
	assert.equal(replaceInline(inline('**a**'), caret(1), 'b', []).raw, '**a**b');
	assert.equal(replaceInline(inline('**a**'), caret(0, 1), '').raw, '');
});

test('inline links and URLs stay intact and a pasted internal link resolves in other namespaces', () => {
	const raw = 'Read [[wiki::home|Start]] and https://site.example/a/b';
	const model = inline(raw);
	assert.equal(model.text, 'Read Start and https://site.example/a/b');
	assert.equal(replaceInline(model, caret(5, 10), '[[wiki::other|Next]]').raw, raw.replace('home|Start', 'other|Next'));
	assert.throws(() => format(model, caret(6, 8), 'bold'));
	assert.throws(() => replaceInline(model, caret(7), 'x'));
	const changed = replaceInline(model, caret(0, 4), 'Visit').raw;
	assert.equal(changed, raw.replace('Read', 'Visit'));
	assert.match(renderDokuWiki(changed, { currentSlug: 'trip:plans' }), /data-wiki-page="home"/);
});

test('editing one section leaves preceding and following sections intact', () => {
	const raw = '====== A ======\nFirst\n====== B ======\n  [ ] task\n====== C ======\nLast';
	const section = getWikiSection(raw, 1)!;
	const task = parseBlocks(section.content)[1];
	const replacement = splice(section.content, task.from, task.to, '**task**');
	assert.equal(replaceWikiSection(raw, 1, replacement), raw.replace('task', '**task**'));
});

test('native fields, preview toggles and section edits retain surrounding mixed line endings', () => {
	const raw = '====== A ======\r\n  [ ] one\r\n====== B ======\ntwo\n';
	const normalized = raw.replace(/\r\n/g, '\n');
	assert.equal(draftOffset(raw, normalized.indexOf('two')), raw.indexOf('two'));
	assert.equal(textareaEdit(raw, normalized.replace('two', 'three')), raw.replace('two', 'three'));
	const section = getWikiSection(raw, 0)!;
	assert.equal(section.content, '====== A ======\r\n  [ ] one');
	assert.equal(replaceWikiSection(raw, 0, toggleWikiTask(section.content, 1)!), raw.replace('[ ]', '[x]'));
	assert.equal(toggleWikiTask(raw, 1), raw.replace('[ ]', '[x]'));
});
