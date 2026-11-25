import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, componentFunctions, transpile, Y } from './helpers/app.mjs';

test('formatCustomLocationsText and parseCustomLocationsText round-trip and accept flexible syntax', () => {
    const app = createApp();
    try {
        const { formatCustomLocationsText, parseCustomLocationsText } = app.load('src/lib/customLocationsText.ts');
        const formatted = formatCustomLocationsText([
            { id: 'custom-2', name: 'Local Bakery', tags: ['bakery'], latitude: -37.75, longitude: 145.01 },
            { id: 'custom-1', name: 'Home Base', tags: ['home', 'office'], latitude: -37.8136, longitude: 144.9631, address: '1 Main St, Melbourne', startingPoint: true }
        ]);
        assert.equal(formatted, [
            'Name: Home Base\nTags: #home #office\nCoords: -37.8136, 144.9631\nAddress: 1 Main St, Melbourne\nStarting point: yes',
            'Name: Local Bakery\nTags: #bakery\nCoords: -37.75, 145.01'
        ].join('\n\n'));

        assert.deepEqual(parseCustomLocationsText(formatted), [
            { name: 'Home Base', tags: ['home', 'office'], latitude: -37.8136, longitude: 144.9631, address: '1 Main St, Melbourne', startingPoint: true },
            { name: 'Local Bakery', tags: ['bakery'], latitude: -37.75, longitude: 145.01, startingPoint: false }
        ]);

        // Supports Unicode minus, separate Latitude/Longitude, comma tags, and CRLF.
        const flexible = parseCustomLocationsText(
            'Name: Corner Shop\r\nTags: milk, #bread\r\nLatitude: −37.8\r\nLongitude: 144.9\r\nStart: true\r\n'
        );
        assert.deepEqual(flexible, [
            { name: 'Corner Shop', tags: ['milk', 'bread'], latitude: -37.8, longitude: 144.9, startingPoint: true }
        ]);

        assert.deepEqual(parseCustomLocationsText('   \n\n  '), []);
    } finally {
        app.dispose();
    }
});

test('parseCustomLocationsText reports clear validation errors', () => {
    const app = createApp();
    try {
        const { parseCustomLocationsText } = app.load('src/lib/customLocationsText.ts');
        for (const [text, pattern] of [
            ['Tags: #shop\nCoords: -37.8, 144.9', /missing Name/],
            ['Name: Shop\nCoords: -37.8, 144.9', /missing Tags/],
            ['Name: Shop\nTags: #bad-tag\nCoords: -37.8, 144.9', /invalid tag/],
            ['Name: Shop\nTags: #shop', /missing Coords/],
            ['Name: Shop\nTags: #shop\nCoords: -99, 144.9', /latitude from/],
            ['Name: Shop\nTags: #shop\nCoords: -37.8, 144.9\nStarting point: maybe', /yes or no/],
            ['Name: Shop\nTags: #shop\nCoords: -37.8, 144.9\nUnknown: x', /unknown field/],
            ['Name: Shop\nTags: #a\nCoords: -37.8, 144.9\n\nName: shop\nTags: #b\nCoords: -37.9, 145', /duplicate location name/],
        ]) {
            assert.throws(() => parseCustomLocationsText(text), pattern, text);
        }
    } finally {
        app.dispose();
    }
});

test('mergeCustomLocations adds new entries, updates matching names without deleting others, preserves IDs and supports single-step undo', () => {
    const app = createApp();
    try {
        app.data.saveCustomLocation({ id: 'custom-keep', name: 'Keep Me', tags: ['keep'], latitude: -37.7, longitude: 144.9 });
        app.data.saveCustomLocation({ id: 'custom-home', name: 'Home', tags: ['home'], latitude: -37.8, longitude: 144.95, startingPoint: true });
        app.data.saveStartingLocation({
            source: 'custom', customLocationId: 'custom-home', label: 'Home',
            latitude: -37.8, longitude: 144.95, accuracy: null, updatedAt: '2026-11-26T00:00:00.000Z'
        });
        app.store.getUndoManager().clear();

        const result = app.data.mergeCustomLocations([
            { name: 'home', tags: ['home', 'parcel'], latitude: -37.81, longitude: 144.96, address: '2 High St', startingPoint: true },
            { name: 'New Cafe', tags: ['coffee'], latitude: -37.82, longitude: 144.97, startingPoint: false }
        ]);
        assert.deepEqual(result, { added: 1, updated: 1 });

        const saved = app.data.readCustomLocations();
        assert.equal(saved.length, 3, 'unmentioned existing location is never deleted');
        assert.ok(saved.some(loc => loc.id === 'custom-keep' && loc.name === 'Keep Me'));
        const home = saved.find(loc => loc.id === 'custom-home');
        assert.equal(home.name, 'home');
        assert.deepEqual(home.tags, ['home', 'parcel']);
        assert.equal(home.address, '2 High St');
        assert.equal(app.data.readStartingLocation().latitude, -37.81, 'active custom starting point coordinates update in place');

        // Turning off startingPoint on the active starting point clears starting-location.
        app.data.mergeCustomLocations([{ name: 'home', tags: ['home'], latitude: -37.81, longitude: 144.96, startingPoint: false }]);
        assert.equal(app.data.readStartingLocation(), null);

        // Undo reverts the last merge atomically, then the first merge atomically.
        app.store.undoLastAction();
        assert.equal(app.data.readStartingLocation().customLocationId, 'custom-home');
        app.store.undoLastAction();
        assert.equal(app.data.readCustomLocations().length, 2);
        assert.equal(app.data.readCustomLocations().find(loc => loc.id === 'custom-home').name, 'Home');
    } finally {
        app.dispose();
    }
});

test('reloadLocationsFromText merges pasted locations, refreshes the text pane, and leaves Yjs unchanged on invalid text', () => {
    const app = createApp();
    try {
        const textLib = app.load('src/lib/customLocationsText.ts');
        app.data.saveCustomLocation({ id: 'custom-one', name: 'Existing Shop', tags: ['shop'], latitude: -37.8, longitude: 144.9 });
        const before = Y.encodeStateAsUpdate(app.doc);

        const state = {
            commitState: app.store.commitState,
            locationsText: 'Name: Bad Entry\nTags: #x',
            locationsTextError: '',
            locationsTextStatus: '',
            parseCustomLocationsText: textLib.parseCustomLocationsText,
            formatCustomLocationsText: textLib.formatCustomLocationsText,
            mergeCustomLocations: app.data.mergeCustomLocations,
            readCustomLocations: app.data.readCustomLocations
        };
        const code = componentFunctions('src/lib/components/NearbyErrandsScreen.svelte', ['reloadLocationsFromText']);
        const { reloadLocationsFromText } = new Function('state', `with(state) { ${transpile(code)}; return { reloadLocationsFromText }; }`)(state);

        reloadLocationsFromText();
        assert.match(state.locationsTextError, /missing Coords/);
        assert.equal(state.locationsTextStatus, '');
        assert.deepEqual(Y.encodeStateAsUpdate(app.doc), before);

        state.locationsText = 'Name: Pasted Pharmacy\nTags: #pharmacy\nCoords: -37.81, 144.96';
        reloadLocationsFromText();
        assert.equal(state.locationsTextError, '');
        assert.equal(state.locationsTextStatus, 'Reloaded: 1 added.');
        assert.ok(state.locationsText.includes('Name: Existing Shop'), 'text pane refreshes to show all merged locations');
        assert.ok(state.locationsText.includes('Name: Pasted Pharmacy'));
    } finally {
        app.dispose();
    }
});
