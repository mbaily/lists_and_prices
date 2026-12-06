import { test } from 'node:test';
import { deepStrictEqual, strictEqual } from 'node:assert';
import { findBillSections, billSectionRows, billLine } from '../src/lib/billsInclude';

test('selects only known, distinct bill sections alongside ordinary references', () => {
	deepStrictEqual(findBillSections('[[bills:upcoming]] [[item:123]] [[bills:DUE_TODAY]] [[bills:upcoming]] [[bills:unknown]]'), ['upcoming', 'due_today']);
});

test('accepts icon includes and ignores malformed or unknown options', () => {
	deepStrictEqual(findBillSections('[[bills:upcoming:icon]] [[BILLS:DUE_TODAY:ICON]] [[bills:upcoming]] [[bills:overdue:other]] [[bills:unknown:icon]]'),
		['upcoming', 'due_today']);
});

test('finds wrapped sections without also displaying them as vertical lists', () => {
	const text = '[[bills:upcoming:wrap]] [[bills:due_today:icon:wrap]] [[bills:overdue:wrap:icon]] [[bills:unscheduled]] [[bills:upcoming:icon:icon]]';
	deepStrictEqual(findBillSections(text), ['upcoming', 'due_today', 'overdue', 'unscheduled']);
	deepStrictEqual(findBillSections(text, false), ['unscheduled']);
	deepStrictEqual(findBillSections('[[bills:upcoming:wrap]] [[bills:upcoming]]', false), ['upcoming']);
});

test('formats bill, payment and budget API fields', () => {
	strictEqual(billLine({ name: 'Power', effective_amount: 25, currency_symbol: '$', next_due_date: '2026-11-01', is_estimated: true }, 'upcoming'), 'Power, ≈$25.00, due 2026-11-01');
	strictEqual(billLine({ bill_name: 'Power', amount_paid: 0, currency_symbol: '$', paid_date: '2026-10-01' }, 'recent_payments'), 'Power, $0.00, Paid 2026-10-01');
	strictEqual(billLine({ currency: 'AUD', amount: 100, currency_symbol: '$' }, 'monthly_estimates'), 'AUD, $100.00');
	strictEqual(billLine({ name: 'Rent', next_due_date: '2026-11-02' }, 'upcoming'), 'Rent, due 2026-11-02');
	strictEqual(billLine({ name: 'Rent' }, 'upcoming'), 'Rent');
});

test('combines overdue and due_today into upcoming without duplicating separately displayed sections', () => {
	const data = {
		overdue: [{ name: 'Water' }],
		due_today: [{ name: 'Exetel' }],
		upcoming: [{ name: 'Power' }]
	};
	deepStrictEqual(billSectionRows(data, 'upcoming'), [{ name: 'Water' }, { name: 'Exetel' }, { name: 'Power' }]);
	deepStrictEqual(billSectionRows(data, 'due_today'), [{ name: 'Water' }, { name: 'Exetel' }]);
	deepStrictEqual(billSectionRows(data, 'overdue'), [{ name: 'Water' }]);
	deepStrictEqual(billSectionRows(data, 'upcoming', ['overdue', 'upcoming']), [{ name: 'Exetel' }, { name: 'Power' }]);
	deepStrictEqual(billSectionRows(data, 'upcoming', ['due_today', 'upcoming']), [{ name: 'Power' }]);
	deepStrictEqual(billSectionRows(data, 'due_today', ['due_today', 'upcoming']), [{ name: 'Water' }, { name: 'Exetel' }]);
	deepStrictEqual(billSectionRows(data, 'upcoming', ['overdue', 'due_today', 'upcoming']), [{ name: 'Power' }]);
	deepStrictEqual(billSectionRows(data, 'due_today', ['overdue', 'due_today']), [{ name: 'Exetel' }]);
	strictEqual(billSectionRows({ due_today: [{ name: 'Exetel' }] }, 'upcoming'), null);
	strictEqual(billSectionRows(null, 'upcoming'), null);
});
