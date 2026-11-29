import assert from 'node:assert/strict';
import test from 'node:test';
import { groupSearchResults, matchedTermIndexes, restoreSavedSearches, searchTerms } from '../src/lib/homeSearch.ts';

const terms = searchTerms('#errand #bank #post #errand', 'or');
const names = ['Pay #bank #errand', '#errand #bank stamps', 'Visit #post', '#bank only', '#post #bank #errand', 'Errand list item'];
const idx = (name: string) => matchedTermIndexes(name, terms);

test('terms are distinct and in typed order; a phrase is one term', () => {
	assert.deepEqual(terms, ['#errand', '#bank', '#post']);
	assert.deepEqual(searchTerms('  Milk  Bread ', 'phrase'), ['milk  bread']);
});

test('grouping by set: exact set is the key, most terms first, ties in typed order', () => {
	const groups = groupSearchResults(names, terms, idx, 'set');
	assert.deepEqual(groups.map((g) => [g.terms.join(', '), g.results]), [
		['#errand, #bank, #post', ['#post #bank #errand']],
		['#errand, #bank', ['Pay #bank #errand', '#errand #bank stamps']],
		['#bank', ['#bank only']],
		['#post', ['Visit #post']],
		['', ['Errand list item']]
	]);
});

test('grouping by single term lists a result under every term it matches', () => {
	const groups = groupSearchResults(names, terms, idx, 'term');
	assert.deepEqual(groups.map((g) => [g.terms[0] ?? '', g.results.length]), [
		['#errand', 3], ['#bank', 4], ['#post', 2], ['', 1]
	]);
});

test('saved searches restore grouping, defaulting to none and never for phrases', () => {
	const [a, b, c] = restoreSavedSearches([
		{ id: '1', name: 'A', query: 'x y', mode: 'or', grouping: 'set' },
		{ id: '2', name: 'B', query: 'x', mode: 'and' },
		{ id: '3', name: 'C', query: 'x', mode: 'phrase', grouping: 'term' }
	]);
	assert.equal(a.grouping, 'set');
	assert.equal(b.grouping, 'none');
	assert.equal(c.grouping, 'none');
});

test('saved searches restore Exclude lists, defaulting to off', () => {
	const [a, b] = restoreSavedSearches([
		{ id: '1', name: 'A', query: 'x', mode: 'or', excludeLists: true },
		{ id: '2', name: 'B', query: 'x', mode: 'or' }
	]);
	assert.equal(a.excludeLists, true);
	assert.equal(b.excludeLists, false);
});
