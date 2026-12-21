import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'svelte/compiler';

const source = readFileSync(new URL('../src/lib/components/ListScreen.svelte', import.meta.url), 'utf8');
const component = parse(source, { modern: true });

function findRules(selector, mediaQuery = null) {
	const found = [];
	function visit(node, currentMedia = null) {
		if (!node || typeof node !== 'object') return;
		let nextMedia = currentMedia;
		if (node.type === 'Atrule' && node.name === 'media') {
			nextMedia = node.prelude?.trim() ?? null;
		}
		if (node.type === 'Rule' && source.slice(node.prelude.start, node.prelude.end) === selector) {
			if (mediaQuery === null || nextMedia === mediaQuery) {
				found.push(source.slice(node.block.start, node.block.end));
			}
		}
		for (const [key, child] of Object.entries(node)) {
			if (key === 'metadata' || key === 'parent') continue;
			if (Array.isArray(child)) child.forEach((entry) => visit(entry, nextMedia));
			else visit(child, nextMedia);
		}
	}
	visit(component.css);
	return found;
}

test('list rows use 4px left padding on both desktop and mobile across plain, priced and heading rows', () => {
	const [desktopList] = findRules('.item-list');
	assert.match(desktopList, /--row-pad-left:\s*4px\s*;/);

	const [mobileList] = findRules('.item-list', '(max-width: 600px)');
	assert.ok(mobileList, 'expected mobile .item-list override');
	assert.doesNotMatch(mobileList, /--row-pad-left:/);

	for (const selector of ['.item-row', '.item-row.priced-row', '.item-row.heading']) {
		const [block] = findRules(selector);
		assert.ok(block, `expected CSS rule for ${selector}`);
		assert.match(block, /var\(--row-pad-left\)/, `${selector} should use --row-pad-left`);
	}

	assert.match(source, /padding-left:calc\(var\(--row-pad-left\)\s*\+\s*\$\{level\}\s*\*\s*var\(--row-indent\)\)/);
});

test('todo checkboxes start flush at the 4px row padding with no collapse spacer ahead of them', () => {
	const [checkBtn] = findRules('.check-btn');
	assert.match(checkBtn, /margin:\s*0\s*;/);
	assert.match(checkBtn, /padding:\s*0\s*;/);

	for (const selector of ['.check-btn', '.note-icon', '.folder-icon']) {
		const [block] = findRules(selector);
		assert.ok(block, `expected CSS rule for ${selector}`);
		assert.match(block, /min-width:\s*var\(--row-icon-width\)\s*;/);
		assert.match(block, /justify-content:\s*flex-start\s*;/);
	}

	const [fineCheck] = findRules('.check-btn', '(pointer: fine)');
	assert.ok(fineCheck);
	assert.doesNotMatch(fineCheck, /min-width:\s*44px/);

	assert.doesNotMatch(source, /collapse-spacer/);
	const rowStart = source.indexOf('id="item-{item.id}"');
	const checkRender = source.indexOf('{@render checkControl(item)}', rowStart);
	const collapseRender = source.indexOf('{@render collapseControl(item)}', rowStart);
	assert.ok(rowStart > 0 && checkRender > rowStart && collapseRender > checkRender,
		'collapseControl should render after checkControl so checkboxes stay 4px from the left edge');
});

test('folder view rows match the gap between the 5px colour tab and checkbox to the row gap on the RHS', () => {
	const homeSource = readFileSync(new URL('../src/lib/components/HomeScreen.svelte', import.meta.url), 'utf8');
	const homeComponent = parse(homeSource, { modern: true });
	const rules = new Map();
	function visit(node) {
		if (!node || typeof node !== 'object') return;
		if (node.type === 'Rule') {
			rules.set(homeSource.slice(node.prelude.start, node.prelude.end), homeSource.slice(node.block.start, node.block.end));
		}
		for (const [key, child] of Object.entries(node)) {
			if (key === 'metadata' || key === 'parent') continue;
			if (Array.isArray(child)) child.forEach(visit);
			else visit(child);
		}
	}
	visit(homeComponent.css);

	assert.match(rules.get('.row'), /gap:\s*0\.5rem\s*;/);
	assert.match(rules.get('.folder-row::before, .list-row::before'), /width:\s*5px\s*;/);
	assert.match(rules.get('.folder-row, .list-row'), /padding-left:\s*calc\(5px \+ 0\.5rem\)\s*;/);
	const checkCircle = rules.get('.check-circle');
	assert.match(checkCircle, /margin:\s*0\s*;/);
	assert.match(checkCircle, /padding:\s*0\s*;/);
	assert.doesNotMatch(checkCircle, /min-width:/);
});
