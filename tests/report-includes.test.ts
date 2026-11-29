import assert from 'node:assert/strict';
import test from 'node:test';
import { reportIncludes, reportNameParts, reportPlainName } from '../src/lib/reportIncludes.ts';

test('finds distinct known includes in order and ignores unknown sections', () => {
	assert.deepEqual(reportIncludes('Pay [[bills:overdue]] [[calendar:today:icon]] [[bills:overdue:wrap]] [[bills:nope]]'), [
		{ type: 'bills', section: 'overdue' },
		{ type: 'calendar', section: 'today' }
	]);
	assert.deepEqual(reportIncludes('plain #tag'), []);
});

test('copy text reads tokens as section labels', () => {
	assert.equal(reportPlainName('Check [[calendar:next_7_days]] and [[bills:due_today:wrap]] [[bills:nope]]'),
		'Check Calendar: Next 7 days and Bills: Due today [[bills:nope]]');
});

test('name parts split include tokens out of text and keep tags', () => {
	const parts = reportNameParts('Week [[calendar:today]] #home');
	assert.deepEqual(parts.map((part) => part.type === 'include' ? part.label : part.value), ['Week ', 'Calendar: Today', ' ', '#home']);
});
