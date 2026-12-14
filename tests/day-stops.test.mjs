import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, merge, componentFunctions, transpile } from './helpers/app.mjs';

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
        const saved = app.data.readNearbyDay();
        return day.planDayStops({ stops, errands, isLocationOptional: nearby.isLocationOptionalErrand,
            places: app.data.readErrandPlaces(), visits: saved.visited, order: saved.order, ...extra });
    };
    /** Taps Visited on a planned stop: the place is ruled out for the errands shown there. */
    const visit = (locations, key, extra = {}) => {
        const stop = plan(locations, extra).stops.find(entry => entry.key === key);
        app.data.markNearbyStopVisited(key, stop.name, stop.errands.map(errand => errand.item.id));
    };
    return { app, list, plan, visit };
}

test('Trip Stops report keeps trip order and combines errands without a stop under Unassigned', () => {
    const { app, list, plan } = setup();
    try {
        const { tripStopsReportLines } = app.load('src/lib/tripStopsReport.ts');
        const milk = app.data.createItem(list, 'Milk #coles');
        const bank = app.data.createItem(list, 'Deposit cash #bank');
        const unmatched = app.data.createItem(list, 'Pick up a script #chemist');
        app.data.saveNearbyDayOrder(['place:mum', 'coles-a']);
        const result = plan([colesA, chemist], {
            added: [{ key: 'place:mum', name: 'Mum', location: null, distanceKm: null }],
            visits: { [chemist.id]: { errandIds: [unmatched], exhaustedIds: [unmatched] } }
        });
        assert.deepEqual(tripStopsReportLines(result), [
            { name: 'Mum', count: 0, errands: [] },
            { name: 'Coles A', count: 1, errands: [{ name: 'Milk #coles', itemId: milk }] },
            { name: 'Unassigned', count: 2, errands: [
                { name: 'Deposit cash #bank', itemId: bank },
                { name: 'Pick up a script #chemist', itemId: unmatched }
            ] }
        ]);
    } finally { app.dispose(); }
});

test('visited places are only suggested again when nowhere else covers an errand', () => {
    const { app, list, plan, visit } = setup();
    try {
        const milk = app.data.createItem(list, 'Milk #coles');
        const panadol = app.data.createItem(list, 'Panadol #chemist');
        const locations = [colesA, colesB, chemist];
        let result = plan(locations);
        assert.deepEqual(result.stops.map(stop => stop.key).sort(), ['chemist-a', 'coles-a']);
        visit(locations, 'coles-a');
        visit(locations, 'chemist-a');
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

test('a visit only rules a place out for the errands open when you left', () => {
    const { app, list, plan, visit } = setup();
    try {
        const milk = app.data.createItem(list, 'Milk #coles');
        const locations = [colesA];
        visit(locations, 'coles-a');
        let result = plan(locations);
        assert.equal(result.stops[0].returnVisit, true, 'milk can only go back to Coles A');
        const bread = app.data.createItem(list, 'Bread #coles');
        result = plan(locations);
        assert.equal(result.stops.length, 1, 'new bread and return milk share one stop');
        assert.equal(result.stops[0].returnVisit, false);
        assert.deepEqual(result.stops[0].errands.map(errand => errand.item.id).sort(), [bread, milk].sort());
        app.data.updateItem(milk, { checked: true });
        assert.deepEqual(plan(locations).stops[0].errands.map(errand => errand.item.id), [bread]);
    } finally { app.dispose(); }
});

test('visiting a return stop again gives up on its errands; undo and new trip bring them back', () => {
    const { app, list, plan, visit } = setup();
    try {
        const panadol = app.data.createItem(list, 'Panadol #chemist');
        const locations = [chemist];
        visit(locations, 'chemist-a');
        assert.equal(plan(locations).stops[0].returnVisit, true);
        visit(locations, 'chemist-a');
        let result = plan(locations);
        assert.deepEqual(result.stops, []);
        assert.deepEqual(result.unavailable.map(errand => errand.item.id), [panadol]);
        app.data.clearNearbyStopVisit('chemist-a');
        assert.equal(plan(locations).stops[0].returnVisit, false);
        visit(locations, 'chemist-a');
        app.data.saveNearbyDayOrder(['chemist-a']);
        app.data.addNearbyDayStop({ key: 'place:mum', name: 'Mum' });
        app.data.startNewNearbyTrip();
        const trip = app.data.readNearbyDay();
        assert.deepEqual([trip.visited, trip.order, trip.added], [{}, [], undefined]);
        assert.ok(trip.startedAt);
        assert.equal(plan(locations).stops[0].returnVisit, false);
    } finally { app.dispose(); }
});

test('the trip has no day boundary; plans saved by older versions still reset once', () => {
    const { app } = setup();
    try {
        app.data.markNearbyStopVisited('coles-a', 'Coles A', ['x']);
        app.data.saveNearbyDayOrder(['chemist-a', 'coles-a']);
        assert.deepEqual(Object.keys(app.data.readNearbyDay('2030-01-01').visited), ['coles-a'], 'a later date changes nothing');
        app.doc.getMap('nearby-day').set('day', { date: '2026-11-21', order: ['coles-a'], visited: { 'coles-a': { name: 'Coles A', visitedAt: new Date().toISOString() } } });
        assert.deepEqual(app.data.readNearbyDay('2026-11-22'), { order: [], visited: {} });
        assert.deepEqual(app.data.readNearbyDay('2026-11-21').order, ['coles-a']);
        app.data.saveNearbyDayOrder(['chemist-a'], '2026-11-22');
        assert.equal(app.data.readSavedNearbyDay().date, undefined, 'the first change drops the old date');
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
    const { app, list, plan, visit } = setup();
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
        visit([colesA], 'place:northland');
        assert.equal(plan([colesA]).stops[0].returnVisit, true);
        const card = app.data.createItem(list, 'Card #errand');
        app.data.setErrandPlace(card, 'Northland', 'errand');
        assert.equal(plan([colesA]).stops[0].returnVisit, false, 'a new errand at a visited typed place is not a return visit');
        app.data.deleteItem(card);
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
        a.data.markNearbyStopVisited('coles-a', 'Coles A', [cash]);
        a.data.setErrandPlace(cash, 'Northland', 'bank');
        merge(a.doc, b.doc);
        assert.deepEqual(b.data.readNearbyDay().visited['coles-a'].errandIds, [cash]);
        assert.equal(b.data.readErrandPlaces()[cash], 'Northland');
        const backup = JSON.parse(JSON.stringify(a.data.exportBackup()));
        assert.equal(backup.nearbyDay.date, undefined);
        assert.deepEqual(backup.errandPlaceHistory, { bank: ['Northland'] });
        a.store.createCommit('Plan');
        a.data.setErrandPlace(cash, null);
        a.store.viewCommit(a.store.readCommits()[0].id);
        assert.throws(() => a.data.markNearbyStopVisited('x', 'X', []), /read-only/);
        assert.throws(() => a.data.startNewNearbyTrip(), /read-only/);
        a.store.exitCommitView();
        a.data.clearNearbyStopVisit('coles-a');
        a.data.importBackup(backup, 'replace');
        assert.equal(a.data.readErrandPlaces()[cash], 'Northland');
        assert.deepEqual(Object.keys(a.data.readNearbyDay().visited), ['coles-a']);
        for (const [key, value, message] of [
            ['nearbyDay', { date: 'today', order: [], visited: {} }, /Invalid nearby day plan/],
            ['nearbyDay', { order: [], visited: { a: { name: 'A', visitedAt: new Date().toISOString(), errandIds: [1] } } }, /Invalid nearby day plan/],
            ['errandPlaces', { [cash]: '' }, /Invalid errand places/],
            ['errandPlaceHistory', { 'bad tag': ['x'] }, /Invalid errand place history/]
        ]) assert.throws(() => a.data.importBackup({ ...backup, [key]: value }, 'replace'), message);
    } finally { a.dispose(); b.dispose(); }
});

test('stops you add stay in the plan, take matching errands first and can be removed', () => {
    const { app, list, plan, visit } = setup();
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
        visit(locations, 'chemist-a', { added: added() });
        assert.ok(!plan(locations, { added: added() }).stops.some(stop => stop.key === 'chemist-a'), 'a visited added stop with nothing new to do drops out');
        app.data.removeNearbyDayStop('coles-b', '2026-11-22');
        result = plan(locations, { added: added() });
        assert.ok(result.stops.some(stop => stop.key === 'coles-a' && !stop.added));
        assert.ok(!result.stops.some(stop => stop.key === 'coles-b'));
        app.data.startNewNearbyTrip();
        assert.equal(app.data.readNearbyDay().added, undefined, 'added stops reset with a new trip');
    } finally { app.dispose(); }
});

test('day plan and place changes stay out of undo, so undo still reverts the last list edit', () => {
    const { app, list } = setup();
    try {
        const cash = app.data.createItem(list, 'Cash #bank');
        app.store.getUndoManager().clear();
        app.data.updateItem(cash, { name: 'Cash $50 #bank' });
        app.data.markNearbyStopVisited('coles-a', 'Coles A', [cash]);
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

test('inline Change opens the place picker on the errand, saves a new place directly, and Clear moves it back to Choose a place', () => {
    const { app, list, plan } = setup();
    try {
        const cash = app.data.createItem(list, 'Cash #bank');
        const parcel = app.data.createItem(list, 'Return parcel #errand');
        app.data.setErrandPlace(cash, 'Northland', 'bank');
        app.data.setErrandPlace(parcel, 'Northland', 'errand');
        const nearby = app.load('src/lib/nearbyErrands.ts');
        const errands = nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders(), false, []);
        const cashErrand = errands.find(errand => errand.item.id === cash);
        const parcelErrand = errands.find(errand => errand.item.id === parcel);

        const state = {
            editingPlaceId: null,
            commitState: app.store.commitState,
            locationOptionalTag: nearby.locationOptionalTag,
            setErrandPlace: app.data.setErrandPlace
        };
        const source = componentFunctions('src/lib/components/NearbyErrandsScreen.svelte', ['placeTag', 'startChangePlace', 'choosePlace', 'clearPlace']);
        const handlers = new Function('state', `with(state) { ${transpile(source)}; return { startChangePlace, choosePlace, clearPlace }; }`)(state);

        handlers.startChangePlace(cashErrand);
        assert.equal(state.editingPlaceId, cash);
        assert.equal(app.data.readErrandPlaces()[cash], 'Northland', 'opening inline Change keeps the current place until changed');

        handlers.choosePlace([{ errand: cashErrand }], 'Preston');
        assert.equal(state.editingPlaceId, null);
        assert.equal(app.data.readErrandPlaces()[cash], 'Preston');
        const moved = plan([]);
        assert.deepEqual(moved.needsPlace, [], 'changing place inline moves the errand directly to the new stop');
        assert.deepEqual(moved.stops.map(stop => [stop.key, stop.errands.map(errand => errand.item.id)]), [
            ['place:northland', [parcel]],
            ['place:preston', [cash]]
        ]);

        handlers.startChangePlace(parcelErrand);
        assert.equal(state.editingPlaceId, parcel);
        handlers.clearPlace(parcelErrand);
        assert.equal(state.editingPlaceId, null);
        assert.equal(app.data.readErrandPlaces()[parcel], undefined);
        assert.deepEqual(plan([]).needsPlace.map(errand => errand.item.id), [parcel]);

        state.commitState.isHistorical = true;
        handlers.startChangePlace(cashErrand);
        assert.equal(state.editingPlaceId, null, 'historical view cannot open inline place editing');
    } finally { app.dispose(); }
});

test('typed places ignore case, extra spaces and punctuation and merge with saved or planned stops of the same name', () => {
    const { app, list, plan, visit } = setup();
    try {
        const day = app.load('src/lib/dayStops.ts');
        assert.equal(day.normalizePlaceName('Hawker St'), 'hawker st');
        assert.equal(day.normalizePlaceName('  hawker   st. '), 'hawker st');
        assert.equal(day.placeKey('Hawker St.'), day.placeKey('Hawker St'));

        // Two typed errands differing only in punctuation/case share one stop.
        const e1 = app.data.createItem(list, 'Drop off keys #errand');
        const e2 = app.data.createItem(list, 'Cash #bank');
        app.data.setErrandPlace(e1, 'Hawker St', 'errand');
        app.data.setErrandPlace(e2, 'hawker st.', 'bank');
        let result = plan([]);
        assert.equal(result.stops.length, 1);
        assert.equal(result.stops[0].key, 'place:hawker st');
        assert.deepEqual(result.stops[0].errands.map(errand => errand.item.id).sort(), [e1, e2].sort());

        // When a saved custom location has the same normalized name (even with no hashtag errands),
        // the typed errands automatically link to it and inherit its coordinates and distance.
        const hawkerSaved = { id: 'custom-hawker', name: 'Hawker St', tags: ['bakery'], latitude: -37.75, longitude: 145.0, address: '12 Hawker St' };
        result = plan([], { customLocations: [hawkerSaved], origin: { latitude: -37.75, longitude: 145.0 } });
        assert.equal(result.stops.length, 1);
        assert.equal(result.stops[0].key, 'custom-hawker');
        assert.equal(result.stops[0].location.id, 'custom-hawker');
        assert.equal(result.stops[0].distanceKm, 0);
        assert.deepEqual(result.stops[0].errands.map(errand => errand.item.id).sort(), [e1, e2].sort());

        // When a hashtag errand also matches that saved location, all errands share the single stop.
        const bread = app.data.createItem(list, 'Sourdough #bakery');
        result = plan([hawkerSaved], { customLocations: [hawkerSaved] });
        assert.equal(result.stops.length, 1);
        assert.equal(result.stops[0].key, 'custom-hawker');
        assert.deepEqual(result.stops[0].errands.map(errand => errand.item.id).sort(), [bread, e1, e2].sort());

        // An added typed stop with the same normalized name does not create a duplicate stop.
        result = plan([hawkerSaved], {
            customLocations: [hawkerSaved],
            added: [{ key: 'place:hawker st', name: 'Hawker St.', location: null, distanceKm: null }]
        });
        assert.equal(result.stops.length, 1);

        // Visiting the merged stop rules out both hashtag and typed errands together.
        visit([hawkerSaved], 'custom-hawker', { customLocations: [hawkerSaved] });
        result = plan([hawkerSaved], { customLocations: [hawkerSaved] });
        assert.equal(result.stops.length, 1);
        assert.equal(result.stops[0].returnVisit, true);

        // Two saved locations with the same normalized name merge into a single stop.
        const hawkerDup = { id: 'custom-hawker-2', name: 'hawker st.', tags: ['hardware'], latitude: -37.75, longitude: 145.0 };
        const nails = app.data.createItem(list, 'Nails #hardware');
        result = plan([hawkerSaved, hawkerDup], { customLocations: [hawkerSaved, hawkerDup] });
        assert.equal(result.stops.length, 1);
        assert.ok(result.stops[0].errands.some(errand => errand.item.id === nails));
        assert.ok(result.stops[0].errands.some(errand => errand.item.id === bread));
    } finally { app.dispose(); }
});

test('Trip Stops report formats inline and one-per-line modes with a per-errand marker', () => {
    const app = createApp();
    try {
        const {
            TRIP_STOPS_ERRAND_MARKER,
            formatTripStopsReportText,
            renderTripStopsSnapshotItems
        } = app.load('src/lib/tripStopsReport.ts');
        const rows = [
            { name: 'Mum', count: 0, errands: [] },
            {
                name: 'Coles & Co',
                count: 2,
                errands: [
                    { name: 'Milk', itemId: '1' },
                    { name: 'Bread <rye>', itemId: '2' }
                ]
            }
        ];

        assert.equal(
            formatTripStopsReportText(rows, false),
            'Trip Stops\n\nMum • 0\nColes & Co • 2 • Milk • Bread <rye>'
        );
        assert.equal(
            formatTripStopsReportText(rows, true),
            `Trip Stops\n\nMum • 0\nColes & Co • 2\n  ${TRIP_STOPS_ERRAND_MARKER} Milk\n  ${TRIP_STOPS_ERRAND_MARKER} Bread <rye>`
        );
        assert.equal(
            formatTripStopsReportText([], true),
            'Trip Stops\n\nNo trip stops or unassigned errands.'
        );

        const inlineHtml = renderTripStopsSnapshotItems(rows, false);
        assert.match(inlineHtml, /Coles &amp; Co<\/strong>.*• .*Milk.*Bread &lt;rye&gt;/);
        assert.doesNotMatch(inlineHtml, /trip-stop-errands/);

        const stackedHtml = renderTripStopsSnapshotItems(rows, true);
        assert.match(stackedHtml, /class="trip-stop-line trip-stop-line-stacked"/);
        assert.match(stackedHtml, /class="trip-stop-errands"/);
        assert.match(stackedHtml, new RegExp(`class="trip-stop-marker" aria-hidden="true">${TRIP_STOPS_ERRAND_MARKER}</span><span>Bread &lt;rye&gt;</span>`));
    } finally { app.dispose(); }
});

test('tasks within a trip stop keep original list order across placed #errand items, return visits, and merged locations', () => {
    const { app, list, plan, visit } = setup();
    try {
        const loyola = { id: 'custom-loyola', name: 'Loyola Crt', tags: ['loyolacrt'], latitude: -37.71, longitude: 145.08 };
        const loyolaDup = { id: 'custom-loyola-2', name: 'loyola crt.', tags: ['garage'], latitude: -37.71, longitude: 145.08 };
        const first = app.data.createItem(list, 'Present #loyolacrt');
        const placed = app.data.createItem(list, 'Metal ruler #errand');
        const merged = app.data.createItem(list, 'Tools #garage');
        const third = app.data.createItem(list, 'Shorts #loyolacrt');
        const fourth = app.data.createItem(list, 'Mouse pad #loyolacrt');
        app.data.setErrandPlace(placed, 'Loyola Crt', 'errand');

        let result = plan([loyola, loyolaDup], { customLocations: [loyola, loyolaDup] });
        assert.equal(result.stops.length, 1);
        assert.deepEqual(
            result.stops[0].errands.map(errand => errand.item.id),
            [first, placed, merged, third, fourth],
            'placed #errand and merged same-name location errands stay in original list order'
        );

        // Visiting Loyola Crt rules out existing items; adding a newer item at the bottom
        // keeps the earlier return-visit items ahead of the new item in original list order.
        visit([loyola, loyolaDup], 'custom-loyola', { customLocations: [loyola, loyolaDup] });
        const fifth = app.data.createItem(list, 'SSD #loyolacrt');
        result = plan([loyola, loyolaDup], { customLocations: [loyola, loyolaDup] });
        assert.deepEqual(
            result.stops[0].errands.map(errand => errand.item.id),
            [first, placed, merged, third, fourth, fifth],
            'return-visit errands stay ahead of later-in-list new errands'
        );

        // Reordering an item in the source list updates the task order inside the stop.
        app.data.reorderSiblings(list, null, 5, 1);
        result = plan([loyola, loyolaDup], { customLocations: [loyola, loyolaDup] });
        assert.deepEqual(
            result.stops[0].errands.map(errand => errand.item.id),
            [first, fifth, placed, merged, third, fourth],
            'moving a task up in the list moves it up in the trip stop'
        );
    } finally { app.dispose(); }
});
