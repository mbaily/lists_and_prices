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

test('list rows use compact left padding on both desktop and mobile across plain, priced and heading rows', () => {
	const [desktopList] = findRules('.item-list');
	assert.match(desktopList, /--row-pad-left:\s*0\.25rem\s*;/);

	const [mobileList] = findRules('.item-list', '(max-width: 600px)');
	assert.ok(mobileList, 'expected mobile .item-list padding override');
	assert.match(mobileList, /--row-pad-left:\s*0\.15rem\s*;/);

	for (const selector of ['.item-row', '.item-row.priced-row', '.item-row.heading']) {
		const [block] = findRules(selector);
		assert.ok(block, `expected CSS rule for ${selector}`);
		assert.match(block, /var\(--row-pad-left\)/, `${selector} should use --row-pad-left`);
	}

	assert.match(source, /padding-left:calc\(var\(--row-pad-left\)\s*\+\s*\$\{level\}\s*\*\s*var\(--row-indent\)\)/);
});

test('todo checkboxes and sibling row icons align flush left without wide centered dead space', () => {
	for (const selector of ['.check-btn', '.note-icon', '.folder-icon']) {
		const [block] = findRules(selector);
		assert.ok(block, `expected CSS rule for ${selector}`);
		assert.match(block, /min-width:\s*var\(--row-icon-width\)\s*;/);
		assert.match(block, /justify-content:\s*flex-start\s*;/);
	}

	const [fineCheck] = findRules('.check-btn', '(pointer: fine)');
	assert.ok(fineCheck);
	assert.doesNotMatch(fineCheck, /min-width:\s*44px/);

	const [collapse] = findRules('.collapse-toggle');
	assert.ok(collapse);
	assert.match(collapse, /width:\s*1rem\s*;/);
	assert.doesNotMatch(collapse, /margin:[^;]*-0\.35rem/);
});
