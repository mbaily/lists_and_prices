import test from 'node:test';
import assert from 'node:assert/strict';
import { extractTags, splitHashtags, splitWithTags } from '../src/lib/tags.ts';
import { importNameKey } from '../server/import-text.ts';

test('all-digit #tokens are not hashtags', () => {
	assert.deepEqual(extractTags('Call #1 then #42 and #2026 #bunnings #1st #v2 #2026tax'), ['bunnings', '1st', 'v2', '2026tax']);
});

test('splitWithTags leaves #1 as text', () => {
	const parts = splitWithTags('Job #1 at #bunnings');
	assert.deepEqual(parts.filter((p) => p.type === 'tag').map((p) => p.value), ['#bunnings']);
	assert.equal(parts.map((p) => p.value).join(''), 'Job #1 at #bunnings');
});

test('splitHashtags leaves #1 as text', () => {
	assert.deepEqual(splitHashtags('#1 #a1').filter((p) => p.type === 'tag').map((p) => p.value), ['#a1']);
});

test('import key keeps a trailing #1', () => {
	assert.equal(importNameKey('Step #1'), 'Step #1');
	assert.equal(importNameKey('Step #1 #shop'), 'Step #1');
});

