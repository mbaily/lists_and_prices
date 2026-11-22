import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitErrandTexts, shareCap, truncateToWidth } from '../src/lib/fitErrands.ts';

const measure = (text: string) => text.length * 10;

test('errands that fit the budget are not shortened', () => {
    assert.deepEqual(fitErrandTexts(['Buy bread', 'Post parcel'], 200, measure), ['Buy bread', 'Post parcel']);
});

test('short errands keep their full text and give their spare share to long ones', () => {
    assert.equal(shareCap([50, 300, 400], 450), 200);
    const long = 'Lost HyperX keyboard at Loyola Crt - there is an empty box in the cupboard';
    const [bread, first, second] = fitErrandTexts(['Buy bread', long, long], 450, measure);
    assert.equal(bread, 'Buy bread');
    assert.ok(first.endsWith('…') && first.length * 10 <= 200, first);
    assert.equal(first, second, 'long errands share the space equally');
    assert.ok([bread, first, second].reduce((sum, text) => sum + measure(text), 0) <= 450);
});

test('cuts at word boundaries without dangling punctuation, or mid-word for one long word', () => {
    assert.equal(truncateToWidth('Lost HyperX keyboard - there is a box', 230, measure), 'Lost HyperX keyboard…');
    assert.equal(truncateToWidth('Supercalifragilistic', 60, measure), 'Super…');
});

test('never shortens below the minimum width, even if the total then exceeds the budget', () => {
    const fitted = fitErrandTexts(['Alpha beta gamma', 'Delta epsilon zeta', 'Eta theta iota'], 60, measure, 80);
    for (const text of fitted) assert.ok(measure(text) <= 80 && text.length >= 4, text);
});
