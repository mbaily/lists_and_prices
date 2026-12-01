import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportTodoCheckbox } from '../src/lib/reportTodoCheckbox';

test('report checkbox markers distinguish unfinished and completed todos', () => {
	assert.deepEqual(reportTodoCheckbox(false), { symbol: '☐', label: 'Uncompleted todo' });
	assert.deepEqual(reportTodoCheckbox(true), { symbol: '☑', label: 'Completed todo' });
});
