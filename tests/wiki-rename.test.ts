import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';
import { readWikiPage, readWikiPages, renameWikiPage, saveWikiPage, isWikiPageRenamable, rewriteItemWikiRefs } from '../src/lib/wiki/data.ts';

function setup() {
	const doc = new Y.Doc();
	saveWikiPage(doc, 'start', { title: 'Home', content: 'See [[recipes]] and [[recipes|Cooking]] and [[wiki:recipes]].' });
	saveWikiPage(doc, 'recipes', { title: 'Recipes', content: 'Links: [[soup]] [[:start]] [[http://x.test|web]]' });
	saveWikiPage(doc, 'soup', { title: 'Soup', content: 'Back to [[recipes]].' });
	saveWikiPage(doc, 'recipes', { title: 'Recipes', content: 'Links: [[soup]] [[:start]] [[http://x.test|web]] v2' });
	return doc;
}

test('renaming moves the page, keeps history and rewrites links in pages and items', () => {
	const doc = setup();
	const renamed: [string, string][] = [];
	const result = renameWikiPage(doc, 'recipes', 'food:recipes', 'Recipes', [
		{ id: 'a', name: 'Cook [[wiki:recipes|tonight]] #home' },
		{ id: 'b', name: 'Other [[wiki:soup]]' }
	], (id, name) => renamed.push([id, name]));

	assert.deepEqual(result, { id: 'food:recipes', pages: 2, items: 1 });
	assert.equal(readWikiPage(doc, 'recipes'), null);
	const page = readWikiPage(doc, 'food:recipes')!;
	assert.equal(page.id, 'food:recipes');
	assert.equal(page.revisions?.length, 1, 'history moves with the page');
	// [[soup]] still reaches the root page because food:soup does not exist.
	assert.equal(page.content, 'Links: [[soup]] [[:start]] [[http://x.test|web]] v2');
	assert.equal(readWikiPage(doc, 'start')!.content, 'See [[:food:recipes]] and [[:food:recipes|Cooking]] and [[:food:recipes]].');
	assert.equal(readWikiPage(doc, 'soup')!.content, 'Back to [[:food:recipes]].');
	assert.deepEqual(renamed, [['a', 'Cook [[wiki:food:recipes|tonight]] #home']]);
	assert.deepEqual(readWikiPages(doc).map((p) => p.id).sort(), ['food:recipes', 'soup', 'start']);
});

test('links whose meaning would change after a namespace move become absolute', () => {
	const doc = setup();
	saveWikiPage(doc, 'food:soup', { title: 'Food soup', content: 'x' });
	saveWikiPage(doc, 'notes', { title: 'Notes', content: '[[.:soup]] [[soup|S]]' });
	renameWikiPage(doc, 'notes', 'old:notes', '', [], () => {});
	// Before: both reached root soup. In old:, [[.:soup]] would reach old:soup.
	assert.equal(readWikiPage(doc, 'old:notes')!.content, '[[:soup]] [[soup|S]]');
	renameWikiPage(doc, 'old:notes', 'food:notes', '', [], () => {});
	// In food:, bare [[soup]] would now reach food:soup.
	assert.equal(readWikiPage(doc, 'food:notes')!.content, '[[:soup]] [[:soup|S]]');
});

test('changing only the title keeps the id and records a revision', () => {
	const doc = setup();
	const result = renameWikiPage(doc, 'soup', 'soup', 'Soups', [], () => assert.fail('no item changes'));
	assert.deepEqual(result, { id: 'soup', pages: 0, items: 0 });
	const page = readWikiPage(doc, 'soup')!;
	assert.equal(page.title, 'Soups');
	assert.equal(page.revisions?.at(-1)?.title, 'Soup');
});

test('refuses existing targets, the home page and linked item pages', () => {
	const doc = setup();
	assert.throws(() => renameWikiPage(doc, 'soup', 'Recipes', '', [], () => {}), /already exists/);
	assert.throws(() => renameWikiPage(doc, 'start', 'home', '', [], () => {}), /cannot be renamed/);
	assert.throws(() => renameWikiPage(doc, 'soup', 'start', '', [], () => {}), /different page name/);
	assert.equal(isWikiPageRenamable('item:abc'), false);
	assert.equal(isWikiPageRenamable('projects:start'), true);
	assert.equal(rewriteItemWikiRefs('[[wiki:Recipes]] [[wiki:soup]]', 'recipes', 'x'), '[[wiki:x]] [[wiki:soup]]');
});
