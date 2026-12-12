import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from './helpers/app.mjs';

const loyola = { id: 'loyola', name: 'Loyola Crt', tags: ['loyolacrt'], latitude: -37.81, longitude: 144.96 };
const hawker = { id: 'hawker', name: 'Hawker St', tags: ['hawkerst'], latitude: -37.82, longitude: 144.97 };
const colesA = { id: 'coles-a', name: 'Coles A', tags: ['coles'], latitude: -37.83, longitude: 144.98 };
const colesB = { id: 'coles-b', name: 'Coles B', tags: ['coles'], latitude: -37.84, longitude: 144.99 };
const locations = [loyola, hawker, colesA, colesB];

function setup() {
    const app = createApp();
    const nearby = app.load('src/lib/nearbyErrands.ts');
    const day = app.load('src/lib/dayStops.ts');
    const legs = app.load('src/lib/moveLegs.ts');
    const folder = app.data.createFolder('Errands', null);
    const list = app.data.createList('Tasks', folder, 'plain');
    const isPlace = () => legs.placeTagChecker(locations);
    const plan = (extra = {}) => {
        const saved = app.data.readNearbyDay();
        const errands = legs.expandMoveLegs(nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders(), false, locations), isPlace(), saved.legs ?? {});
        const stops = nearby.nearbyStops(locations, null, 5, errands);
        const order = extra.order ?? saved.order;
        const result = day.planDayStops({ stops, errands, isLocationOptional: nearby.isLocationOptionalErrand,
            places: app.data.readErrandPlaces(), visits: saved.visited, order, ...extra });
        return legs.orderMoveLegs(result, stops, order);
    };
    /** Each stop as "key: leg labels", in trip order. */
    const summary = (result) => result.stops.map(stop => `${stop.key}: ${stop.errands.map(errand => errand.leg ? `${errand.leg.sourceId}#${errand.leg.index + 1}${errand.leg.active ? '' : '…'}` : errand.item.id).join(' ')}`);
    return { app, legs, list, plan, summary, isPlace };
}

test('arrows split place tags into ordered groups; spaces are required', () => {
    const { app, legs, isPlace } = setup();
    try {
        const check = isPlace();
        assert.deepEqual(legs.moveTagGroups('Sharpie #loyolacrt -> #hawkerst', check), [['loyolacrt'], ['hawkerst']]);
        assert.deepEqual(legs.moveTagGroups('Box #coles #loyolacrt → #hawkerst -> #coles', check), [['coles', 'loyolacrt'], ['hawkerst'], ['coles']]);
        assert.equal(legs.moveTagGroups('Sharpie #loyolacrt ->#hawkerst', check), null, 'no space after the arrow');
        assert.equal(legs.moveTagGroups('Sharpie #loyolacrt-> #hawkerst', check), null, 'no space before the arrow');
        assert.equal(legs.moveTagGroups('Sharpie #loyolacrt #hawkerst', check), null, 'no arrow: either place');
        assert.deepEqual(legs.moveTagGroups('Urgent #urgent -> #hawkerst -> #coles', check), [['hawkerst'], ['coles']], 'groups without a place are dropped');
        assert.equal(legs.moveTagGroups('Thing #urgent -> #hawkerst', check), null, 'one place group left: ordinary errand');
        assert.deepEqual(legs.moveTagGroups('Cash #errand -> #hawkerst', check), [['errand'], ['hawkerst']], 'location-free tags count as places');
    } finally { app.dispose(); }
});

test('a move errand shows at both places, pickup first', () => {
    const { app, list, plan, summary } = setup();
    try {
        const id = app.data.createItem(list, 'Move 1 Sharpie #loyolacrt -> #hawkerst');
        assert.deepEqual(summary(plan()), [`loyola: ${id}#1`, `hawker: ${id}#2…`]);
        // Dragging Hawker St first cannot break the order: a stop holding only the drop-off moves after the pickup.
        assert.deepEqual(summary(plan({ order: ['hawker', 'loyola'] })), [`loyola: ${id}#1`, `hawker: ${id}#2…`]);
        // Even when dragged before the pickup, each place stays a single stop with all its errands grouped together.
        const pens = app.data.createItem(list, 'Pens #hawkerst');
        assert.deepEqual(summary(plan({ order: ['hawker', 'loyola'] })), [`hawker: ${id}#2… ${pens}`, `loyola: ${id}#1`]);
    } finally { app.dispose(); }
});

test('without arrows, several place tags still mean any one of them', () => {
    const { app, list, plan } = setup();
    try {
        app.data.createItem(list, 'Sharpie #loyolacrt #hawkerst');
        assert.equal(plan().stops.length, 1);
    } finally { app.dispose(); }
});

test('there and back again keeps each place as a single stop', () => {
    const { app, list, plan, summary } = setup();
    try {
        const id = app.data.createItem(list, 'Borrow drill #loyolacrt -> #hawkerst -> #loyolacrt');
        const result = plan();
        assert.deepEqual(summary(result), [`loyola: ${id}#1 ${id}#3…`, `hawker: ${id}#2…`]);
        assert.ok(result.stops.every(stop => stop.repeatOf === undefined && stop.visitNumber === undefined));
    } finally { app.dispose(); }
});

test('opposite moves keep each place as a single stop with all its legs grouped', () => {
    const { app, list, plan, summary } = setup();
    try {
        const x = app.data.createItem(list, 'X #loyolacrt -> #hawkerst');
        const y = app.data.createItem(list, 'Y #hawkerst -> #loyolacrt');
        const lines = summary(plan({ order: ['loyola', 'hawker'] }));
        assert.deepEqual(lines, [`loyola: ${x}#1 ${y}#2…`, `hawker: ${x}#2… ${y}#1`]);
    } finally { app.dispose(); }
});

test('a later stop covering the leg is used before adding a repeat visit', () => {
    const { app, list, plan, summary } = setup();
    try {
        const shop = app.data.createItem(list, 'Bread #coles');
        const move = app.data.createItem(list, 'Return bag #hawkerst -> #coles');
        const other = app.data.createItem(list, 'Milk #coles #loyolacrt');
        // Coles A before Hawker St, Coles B after it: the drop-off goes to Coles B.
        app.data.createItem(list, 'Eggs #coles');
        const result = plan({ order: ['coles-a', 'hawker', 'coles-b'], added: [{ key: 'coles-b', name: 'Coles B', location: colesB, distanceKm: null }] });
        const lines = summary(result);
        assert.ok(lines.some(line => line.startsWith('coles-b:') && line.includes(`${move}#2…`)), lines.join('\n'));
        assert.ok(!lines.some(line => line.includes('~visit')), lines.join('\n'));
        void shop; void other;
    } finally { app.dispose(); }
});

test('done legs drop out and the next leg becomes active; the last leg is kept', () => {
    const { app, list, plan, summary } = setup();
    try {
        const id = app.data.createItem(list, 'Move #loyolacrt -> #hawkerst -> #coles');
        app.data.setNearbyLegsDone(id, 1);
        assert.deepEqual(summary(plan()).filter(line => !line.endsWith(': ')), [`hawker: ${id}#2`, `coles-a: ${id}#3…`]);
        app.data.setNearbyLegsDone(id, 9);
        assert.deepEqual(summary(plan()), [`coles-a: ${id}#3`], 'progress is capped at the last leg');
        app.data.setNearbyLegsDone(id, 0);
        assert.equal(app.data.readNearbyDay().legs, undefined);
        app.data.setNearbyLegsDone(id, 2);
        app.data.startNewNearbyTrip();
        assert.equal(app.data.readNearbyDay().legs, undefined, 'New trip clears move progress');
    } finally { app.dispose(); }
});

test('a visit rules a place out only for active legs', () => {
    const { app, list, plan, summary } = setup();
    try {
        const id = app.data.createItem(list, 'Move #coles -> #hawkerst -> #coles');
        const first = plan().stops[0];
        assert.equal(first.key, 'coles-a');
        // Leave Coles A without the pickup: only leg 1 is ruled out there.
        const active = first.errands.filter(errand => !errand.leg || errand.leg.active).map(errand => errand.item.id);
        app.data.markNearbyStopVisited(first.key, first.name, active);
        const lines = summary(plan());
        assert.ok(lines[0].startsWith(`coles-b: ${id}#1`), 'pickup moves to the other Coles');
        assert.ok(lines.includes(`hawker: ${id}#2…`));
        assert.ok(lines.some(line => line.includes(`${id}#3…`)), 'the last leg can still go to a Coles');
        assert.ok(!lines.some(line => line.includes('~visit')), 'no repeat visits are created');
    } finally { app.dispose(); }
});

test('destination with ordinary errands stays one stop when not explicitly ordered before pickup', () => {
    const { app, list, plan, summary } = setup();
    try {
        const move1 = app.data.createItem(list, 'Move Sharpie #loyolacrt -> #hawkerst');
        const move2 = app.data.createItem(list, 'Move Tape #loyolacrt -> #hawkerst');
        const pens = app.data.createItem(list, 'Pens #hawkerst');
        const paper = app.data.createItem(list, 'Paper #hawkerst');
        // Without a saved order, suggestStops puts Hawker St first because it covers more errands;
        // orderMoveLegs should move Hawker St after Loyola Crt as one stop rather than splitting it.
        const defaultPlan = plan();
        assert.equal(defaultPlan.stops.length, 2);
        assert.equal(defaultPlan.stops[0].key, 'loyola');
        assert.equal(defaultPlan.stops[1].key, 'hawker');
        assert.equal(defaultPlan.stops[1].visitNumber, undefined);
        assert.deepEqual(
            defaultPlan.stops[1].errands.map(e => e.leg ? `${e.leg.sourceId}#${e.leg.index + 1}` : e.item.id).sort(),
            [`${move1}#2`, `${move2}#2`, paper, pens].sort()
        );
        // Same when Hawker St was already in saved order, but the pickup stop is new (not in order).
        const partialOrder = plan({ order: ['hawker'] });
        assert.equal(partialOrder.stops.length, 2);
        assert.deepEqual(partialOrder.stops.map(s => s.key), ['loyola', 'hawker']);
        // Multi-hop chain without cycles resolves in one visit per stop: loyola -> hawker -> coles.
        const hop = app.data.createItem(list, 'Deliver box #hawkerst -> #coles');
        const bread = app.data.createItem(list, 'Bread #coles');
        const chainPlan = plan();
        assert.deepEqual(chainPlan.stops.map(s => s.key), ['loyola', 'hawker', 'coles-a']);
        assert.ok(!chainPlan.stops.some(s => s.visitNumber !== undefined));
        void hop; void bread;
    } finally { app.dispose(); }
});

test('multiple waiting legs at a stop dragged before pickup move together without an orphan visit 2', () => {
    const { app, list, plan, summary } = setup();
    try {
        const move1 = app.data.createItem(list, 'Move Sharpie #loyolacrt -> #hawkerst');
        const move2 = app.data.createItem(list, 'Move Tape #loyolacrt -> #hawkerst');
        const result = plan({ order: ['hawker', 'loyola'] });
        assert.deepEqual(summary(result), [`loyola: ${move1}#1 ${move2}#1`, `hawker: ${move1}#2… ${move2}#2…`]);
        assert.equal(result.stops[1].visitNumber, undefined);
        assert.equal(result.stops[1].repeatOf, undefined);
    } finally { app.dispose(); }
});
