import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, merge } from './helpers/app.mjs';

const colesA = { id: 'coles-a', name: 'Coles A', tags: ['coles', 'supermarket'], latitude: -37.81, longitude: 144.96 };
const colesB = { id: 'coles-b', name: 'Coles B', tags: ['coles', 'supermarket'], latitude: -37.82, longitude: 144.97 };
const chemist = { id: 'chemist-a', name: 'Chemist A', tags: ['chemist'], latitude: -37.83, longitude: 144.98 };

function setup() {
    const app = createApp();
    const nearby = app.load('src/lib/nearbyErrands.ts');
    const day = app.load('src/lib/dayStops.ts');
    const folder = app.data.createFolder('Errands', null);
    const list = app.data.createList('Tasks', folder, 'plain');
    const plan = (locations, extra = {}) => {
        const errands = nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders(), false, locations);
        const stops = nearby.nearbyStops(locations, null, 5, errands);
        const saved = app.data.readNearbyDay(extra.today ?? '2026-11-22');
        return day.planDayStops({ stops, errands, isLocationOptional: nearby.isLocationOptionalErrand,
            places: app.data.readErrandPlaces(), visited: new Set(Object.keys(saved.visited)), order: saved.order, ...extra });
    };
    return { app, list, plan };
}

test('visited places are only suggested again when nowhere else covers an errand', () => {
    const { app, list, plan } = setup();
    try {
        const milk = app.data.createItem(list, 'Milk #coles');
        const panadol = app.data.createItem(list, 'Panadol #chemist');
        const locations = [colesA, colesB, chemist];
        let result = plan(locations);
        assert.deepEqual(result.stops.map(stop => stop.key).sort(), ['chemist-a', 'coles-a']);
        app.data.setNearbyStopVisited('coles-a', 'Coles A', true, '2026-11-22');
        app.data.setNearbyStopVisited('chemist-a', 'Chemist A', true, '2026-11-22');
        result = plan(locations);
        const coles = result.stops.find(stop => stop.errands.some(errand => errand.item.id === milk));
        assert.equal(coles.key, 'coles-b', 'unfinished milk moves to another Coles');
        assert.equal(coles.returnVisit, false);
        const again = result.stops.find(stop => stop.errands.some(errand => errand.item.id === panadol));
        assert.equal(again.key, 'chemist-a', 'only one chemist, so a return visit is suggested');
        assert.equal(again.returnVisit, true);
        assert.deepEqual(result.unavailable, []);
    } finally { app.dispose(); }
});

test('the day plan resets on a new local date', () => {
    const { app } = setup();
    try {
        app.data.setNearbyStopVisited('coles-a', 'Coles A', true, '2026-11-22');
        app.data.saveNearbyDayOrder(['chemist-a', 'coles-a'], '2026-11-22');
        assert.deepEqual(Object.keys(app.data.readNearbyDay('2026-11-22').visited), ['coles-a']);
        assert.deepEqual(app.data.readNearbyDay('2026-11-22').order, ['chemist-a', 'coles-a']);
        assert.deepEqual(app.data.readNearbyDay('2026-11-23'), { date: '2026-11-23', order: [], visited: {} });
        app.data.setNearbyStopVisited('coles-b', 'Coles B', true, '2026-11-23');
        assert.deepEqual(Object.keys(app.data.readNearbyDay('2026-11-23').visited), ['coles-b']);
        assert.deepEqual(app.data.readNearbyDay('2026-11-23').order, []);
    } finally { app.dispose(); }
});

test('dragged order wins and new stops go at the end', () => {
    const { app, list, plan } = setup();
    try {
        app.data.createItem(list, 'Milk #coles');
        app.data.createItem(list, 'Panadol #chemist');
        app.data.saveNearbyDayOrder(['chemist-a', 'coles-a'], '2026-11-22');
        assert.deepEqual(plan([colesA, chemist]).stops.map(stop => stop.key), ['chemist-a', 'coles-a']);
        const cash = app.data.createItem(list, 'Cash #bank');
        app.data.setErrandPlace(cash, 'ATM at Northland', 'bank');
        assert.deepEqual(plan([colesA, chemist]).stops.map(stop => stop.key), ['chemist-a', 'coles-a', 'place:atm at northland']);
        app.data.saveNearbyDayOrder(['coles-a', 'place:atm at northland'], '2026-11-22');
        assert.deepEqual(app.data.readNearbyDay('2026-11-22').order, ['coles-a', 'place:atm at northland', 'chemist-a']);
    } finally { app.dispose(); }
});

test('location-free errands wait for a place, then share a stop by place name', () => {
    const { app, list, plan } = setup();
    try {
        const cash = app.data.createItem(list, 'Cash #bank');
        const parcel = app.data.createItem(list, 'Return parcel #errand');
        let result = plan([colesA]);
        assert.deepEqual(result.needsPlace.map(errand => errand.item.id), [cash, parcel]);
        assert.deepEqual(result.stops, []);
        app.data.setErrandPlace(cash, '  Northland  ', 'bank');
        app.data.setErrandPlace(parcel, 'northland', 'errand');
        result = plan([colesA]);
        assert.deepEqual(result.needsPlace, []);
        assert.equal(result.stops.length, 1);
        assert.equal(result.stops[0].key, 'place:northland');
        assert.deepEqual(result.stops[0].errands.map(errand => errand.item.id), [cash, parcel]);
        app.data.setNearbyStopVisited('place:northland', 'Northland', true, '2026-11-22');
        assert.equal(plan([colesA]).stops[0].returnVisit, true);
        app.data.setErrandPlace(cash, null);
        assert.deepEqual(plan([colesA]).needsPlace.map(errand => errand.item.id), [cash]);
    } finally { app.dispose(); }
});

test('place history is kept per hashtag, most recent first, without duplicates', () => {
    const { app, list } = setup();
    try {
        const cash = app.data.createItem(list, 'Cash #bank');
        const parcel = app.data.createItem(list, 'Parcel #errand');
        app.data.setErrandPlace(cash, 'CBA ATM Northland', 'bank');
        app.data.setErrandPlace(cash, 'NAB Preston', 'bank');
        app.data.setErrandPlace(cash, 'cba atm northland', 'bank');
        app.data.setErrandPlace(parcel, 'Post office', 'errand');
        assert.deepEqual(app.data.readErrandPlaceHistory(), { bank: ['cba atm northland', 'NAB Preston'], errand: ['Post office'] });
        app.data.forgetErrandPlace('bank', 'NAB PRESTON');
        assert.deepEqual(app.data.readErrandPlaceHistory().bank, ['cba atm northland']);
        app.data.setErrandPlace('missing-item', 'Somewhere', 'bank');
        assert.equal(app.data.readErrandPlaces()['missing-item'], undefined);
    } finally { app.dispose(); }
});

test('day plan, places and history sync, back up, restore and are read-only in history', () => {
    const a = createApp(), b = createApp();
    try {
        const folder = a.data.createFolder('Errands', null);
        const list = a.data.createList('Tasks', folder, 'plain');
        const cash = a.data.createItem(list, 'Cash #bank');
        merge(a.doc, b.doc);
        const today = a.data.localDateKey();
        a.data.setNearbyStopVisited('coles-a', 'Coles A', true);
        a.data.setErrandPlace(cash, 'Northland', 'bank');
        merge(a.doc, b.doc);
        assert.deepEqual(Object.keys(b.data.readNearbyDay(today).visited), ['coles-a']);
        assert.equal(b.data.readErrandPlaces()[cash], 'Northland');
        const backup = JSON.parse(JSON.stringify(a.data.exportBackup()));
        assert.equal(backup.nearbyDay.date, today);
        assert.deepEqual(backup.errandPlaceHistory, { bank: ['Northland'] });
        a.store.createCommit('Plan');
        a.data.setErrandPlace(cash, null);
        a.store.viewCommit(a.store.readCommits()[0].id);
        assert.throws(() => a.data.setNearbyStopVisited('x', 'X', true), /read-only/);
        a.store.exitCommitView();
        a.data.setNearbyStopVisited('coles-a', 'Coles A', false);
        a.data.importBackup(backup, 'replace');
        assert.equal(a.data.readErrandPlaces()[cash], 'Northland');
        assert.deepEqual(Object.keys(a.data.readNearbyDay(today).visited), ['coles-a']);
        for (const [key, value, message] of [
            ['nearbyDay', { date: 'today', order: [], visited: {} }, /Invalid nearby day plan/],
            ['errandPlaces', { [cash]: '' }, /Invalid errand places/],
            ['errandPlaceHistory', { 'bad tag': ['x'] }, /Invalid errand place history/]
        ]) assert.throws(() => a.data.importBackup({ ...backup, [key]: value }, 'replace'), message);
    } finally { a.dispose(); b.dispose(); }
});

test('stops you add stay in the plan, take matching errands first and can be removed', () => {
    const { app, list, plan } = setup();
    try {
        const milk = app.data.createItem(list, 'Milk #coles');
        const locations = [colesA, colesB, chemist];
        const added = () => (app.data.readNearbyDay('2026-11-22').added ?? []).map(stop => ({
            key: stop.key, name: stop.name, location: locations.find(location => location.id === stop.locationId) ?? null, distanceKm: null }));
        assert.equal(plan(locations).stops[0].key, 'coles-a');
        app.data.addNearbyDayStop({ key: 'coles-b', name: 'Coles B', locationId: 'coles-b' }, ['coles-a'], '2026-11-22');
        app.data.addNearbyDayStop({ key: 'place:mum', name: '  Mum ' }, ['coles-a', 'coles-b'], '2026-11-22');
        app.data.addNearbyDayStop({ key: 'chemist-a', name: 'Chemist A', locationId: 'chemist-a' }, ['coles-b', 'place:mum'], '2026-11-22');
        let result = plan(locations, { added: added() });
        assert.deepEqual(result.stops.map(stop => stop.key), ['coles-b', 'place:mum', 'chemist-a'], 'the added Coles takes the milk, so Coles A drops out');
        assert.deepEqual(result.stops[0].errands.map(errand => errand.item.id), [milk]);
        assert.equal(result.stops[1].name, 'Mum');
        assert.deepEqual(result.stops[2].errands, [], 'added stops stay without errands');
        assert.ok(result.stops.every(stop => stop.added));
        app.data.addNearbyDayStop({ key: 'place:mum', name: 'Mum' }, [], '2026-11-22');
        assert.equal(app.data.readNearbyDay('2026-11-22').added.length, 3, 'adding twice changes nothing');
        app.data.setNearbyStopVisited('chemist-a', 'Chemist A', true, '2026-11-22');
        assert.ok(!plan(locations, { added: added() }).stops.some(stop => stop.key === 'chemist-a'));
        app.data.removeNearbyDayStop('coles-b', '2026-11-22');
        result = plan(locations, { added: added() });
        assert.ok(result.stops.some(stop => stop.key === 'coles-a' && !stop.added));
        assert.ok(!result.stops.some(stop => stop.key === 'coles-b'));
        assert.equal(app.data.readNearbyDay('2026-11-23').added, undefined, 'added stops reset with the day');
    } finally { app.dispose(); }
});

test('day plan and place changes stay out of undo, so undo still reverts the last list edit', () => {
    const { app, list } = setup();
    try {
        const cash = app.data.createItem(list, 'Cash #bank');
        app.store.getUndoManager().clear();
        app.data.updateItem(cash, { name: 'Cash $50 #bank' });
        app.data.setNearbyStopVisited('coles-a', 'Coles A', true);
        app.data.saveNearbyDayOrder(['coles-a', 'chemist-a']);
        app.data.addNearbyDayStop({ key: 'place:mum', name: 'Mum' }, ['coles-a']);
        app.data.setErrandPlace(cash, 'Northland', 'bank');
        app.data.forgetErrandPlace('bank', 'Northland');
        app.data.setErrandPlace(cash, 'Preston', 'bank');
        app.store.undoLastAction();
        assert.equal(app.data.readAllItems().find(item => item.id === cash).name, 'Cash #bank', 'undo reverts the item edit');
        const day = app.data.readNearbyDay();
        assert.deepEqual(Object.keys(day.visited), ['coles-a']);
        assert.deepEqual(day.added.map(stop => stop.key), ['place:mum']);
        assert.equal(app.data.readErrandPlaces()[cash], 'Preston');
        assert.deepEqual(app.data.readErrandPlaceHistory().bank, ['Preston']);
    } finally { app.dispose(); }
});
