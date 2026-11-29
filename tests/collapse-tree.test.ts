import assert from 'node:assert/strict';
import test from 'node:test';
import { buildItemTreeOrder, collapsedAncestorIds, hideCollapsedDescendants } from '../src/lib/hierarchy.ts';
import type { Item } from '../src/lib/data.ts';

function makeItem(overrides: Partial<Item> & { id: string }): Item {
	return { listId: 'list-1', name: overrides.id, price: null, qty: null, checked: false, order: 0, heading: false, parentId: null, note: false, pinned: false, createdAt: null, updatedAt: null, checks: {}, ...overrides };
}

// a ─ b ─ c, a ─ d (note), e; h (heading) ─ i
const items = [
	makeItem({ id: 'a', order: 0 }),
	makeItem({ id: 'b', parentId: 'a', order: 0 }),
	makeItem({ id: 'c', parentId: 'b', order: 0 }),
	makeItem({ id: 'd', parentId: 'a', order: 1, note: true }),
	makeItem({ id: 'e', order: 1 }),
	makeItem({ id: 'h', order: 2, heading: true }),
	makeItem({ id: 'i', parentId: 'h', order: 0 })
];
const ids = (collapsed: string[]) => hideCollapsedDescendants(buildItemTreeOrder(items), items, (id) => collapsed.includes(id)).map(({ item }) => item.id);

test('nothing collapsed shows every row', () => {
	assert.deepEqual(ids([]), ['a', 'b', 'c', 'd', 'e', 'h', 'i']);
});

test('collapsing a parent hides its whole subtree', () => {
	assert.deepEqual(ids(['a']), ['a', 'e', 'h', 'i']);
});

test('a collapsed grandchild stays collapsed when its parent reopens', () => {
	assert.deepEqual(ids(['a', 'b']), ['a', 'e', 'h', 'i']);
	assert.deepEqual(ids(['b']), ['a', 'b', 'd', 'e', 'h', 'i']);
});

test('headings never hide their children', () => {
	assert.deepEqual(ids(['h']), ['a', 'b', 'c', 'd', 'e', 'h', 'i']);
});

test('works on filtered rows', () => {
	const rows = buildItemTreeOrder(items).filter(({ item }) => item.id !== 'b');
	assert.deepEqual(hideCollapsedDescendants(rows, items, (id) => id === 'b').map(({ item }) => item.id), ['a', 'd', 'e', 'h', 'i']);
});

test('collapsedAncestorIds finds folded ancestors to reveal a row', () => {
	const collapsed = (id: string) => id === 'a' || id === 'b';
	assert.deepEqual(collapsedAncestorIds(items, 'c', collapsed), ['b', 'a']);
	assert.deepEqual(collapsedAncestorIds(items, 'b', collapsed), ['a']);
	assert.deepEqual(collapsedAncestorIds(items, 'b', collapsed, true), ['b', 'a']);
	assert.deepEqual(collapsedAncestorIds(items, 'e', collapsed), []);
});
