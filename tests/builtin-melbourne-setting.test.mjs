import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, Y } from './helpers/app.mjs';

const customColes = { id: 'custom-coles', name: 'My Coles', tags: ['coles'], latitude: -37.81, longitude: 144.96, startingPoint: true };
const customWoolies = { id: 'custom-woolies', name: 'My Woolies', tags: ['woolies'], latitude: -37.82, longitude: 144.97 };
const suburbStarting = { latitude: -37.766, longitude: 144.96, source: 'suburb', label: 'Brunswick', accuracy: null, updatedAt: '2026-11-26T00:00:00.000Z' };
const gpsStarting = { latitude: -37.8136, longitude: 144.9631, source: 'gps', label: 'Last GPS location', accuracy: 12, updatedAt: '2026-11-26T00:00:00.000Z' };
const customStarting = { latitude: customColes.latitude, longitude: customColes.longitude, source: 'custom', customLocationId: customColes.id, label: customColes.name, accuracy: null, updatedAt: '2026-11-26T00:00:00.000Z' };

test('useBuiltInMelbourneLocations defaults to false, persists per user in localStorage, and never touches Yjs', () => {
    const app = createApp({ username: 'alice' });
    try {
        const before = Y.encodeStateAsUpdate(app.doc);
        const mod = app.load('src/lib/settings.svelte.ts');
        assert.equal(mod.settings.useBuiltInMelbourneLocations, false);

        mod.updateSettings({ useBuiltInMelbourneLocations: true });
        assert.equal(mod.settings.useBuiltInMelbourneLocations, true);
        assert.deepEqual(Y.encodeStateAsUpdate(app.doc), before, 'device-local setting must not mutate Yjs');
        assert.equal('useBuiltInMelbourneLocations' in app.data.exportBackup(), false);

        // Reload with same storage restores true for alice, while bob stays at default false.
        const reloadedAlice = createApp({ username: 'alice', storage: [...app.storage.entries()] });
        const bob = createApp({ username: 'bob', storage: [...app.storage.entries()] });
        try {
            assert.equal(reloadedAlice.load('src/lib/settings.svelte.ts').settings.useBuiltInMelbourneLocations, true);
            assert.equal(bob.load('src/lib/settings.svelte.ts').settings.useBuiltInMelbourneLocations, false);
        } finally {
            reloadedAlice.dispose();
            bob.dispose();
        }

        // Invalid persisted value falls back safely to false.
        const corrupt = createApp({
            username: 'alice',
            storage: [['pnl_settings:alice', JSON.stringify({ useBuiltInMelbourneLocations: 'yes' })]]
        });
        try {
            assert.equal(corrupt.load('src/lib/settings.svelte.ts').settings.useBuiltInMelbourneLocations, false);
        } finally {
            corrupt.dispose();
        }
    } finally {
        app.dispose();
    }
});

test('ignoring built-in Melbourne locations excludes shops and suburbs while keeping custom locations, derived tags, aliases and location-free hashtags', () => {
    const app = createApp();
    try {
        const nearby = app.load('src/lib/nearbyErrands.ts');
        const retail = app.load('src/lib/retailLocations.ts');
        app.data.saveCustomLocation(customColes);
        app.data.saveCustomLocation(customWoolies);

        const customOnly = nearby.activeLocations(app.data.readCustomLocations(), false);
        const withBuiltIn = nearby.activeLocations(app.data.readCustomLocations(), true);
        assert.deepEqual(customOnly.map(location => location.id).sort(), [customColes.id, customWoolies.id].sort());
        assert.ok(withBuiltIn.length > customOnly.length + 5000);

        const folder = app.data.createFolder('Errands', null);
        const list = app.data.createList('Tasks', folder, 'plain');
        const supermarketTask = app.data.createItem(list, 'Milk #supermarket');
        const aliasTask = app.data.createItem(list, 'Bread #woolworths');
        const kmartTask = app.data.createItem(list, 'Socks #kmart');
        const suburbTask = app.data.createItem(list, 'Drop off keys #brunswick');
        const freeTask = app.data.createItem(list, 'Post parcel #errand');

        const errandsOff = nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders(), false, customOnly);
        assert.deepEqual(
            new Set(errandsOff.map(errand => errand.item.id)),
            new Set([supermarketTask, aliasTask, freeTask]),
            'only custom-location tags (including derived/alias matches) and location-free hashtags qualify when built-in locations are off'
        );

        const stopsOff = nearby.nearbyStops(customOnly, null, 5, errandsOff);
        assert.deepEqual(stopsOff.map(stop => stop.location.id), [customColes.id, customWoolies.id]);
        assert.ok(retail.availableLocationTags(customOnly).some(entry => entry.tag === 'supermarket' && entry.count === 2));
        assert.ok(!retail.availableLocationTags(customOnly).some(entry => entry.tag === 'kmart' || entry.tag === 'brunswick'));

        const errandsOn = nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders(), false, withBuiltIn);
        assert.deepEqual(
            new Set(errandsOn.map(errand => errand.item.id)),
            new Set([supermarketTask, aliasTask, kmartTask, suburbTask, freeTask])
        );
    } finally {
        app.dispose();
    }
});

test('effectiveStartingFilter treats a synced Melbourne suburb as No filter when built-in locations are off without modifying Yjs', () => {
    const app = createApp();
    try {
        const nearby = app.load('src/lib/nearbyErrands.ts');
        app.data.saveCustomLocation(customColes);
        app.data.saveStartingLocation(suburbStarting);
        const before = Y.encodeStateAsUpdate(app.doc);

        assert.deepEqual(
            nearby.effectiveStartingFilter(app.data.readStartingLocation(), app.data.readNearbyLocationFilterEnabled(), false),
            { filterEnabled: false, location: null }
        );
        assert.deepEqual(Y.encodeStateAsUpdate(app.doc), before, 'suburb fallback must not overwrite Yjs state');

        assert.deepEqual(
            nearby.effectiveStartingFilter(app.data.readStartingLocation(), app.data.readNearbyLocationFilterEnabled(), true),
            { filterEnabled: true, location: suburbStarting }
        );

        assert.deepEqual(
            nearby.effectiveStartingFilter(gpsStarting, true, false),
            { filterEnabled: true, location: gpsStarting }
        );
        assert.deepEqual(
            nearby.effectiveStartingFilter(customStarting, true, false),
            { filterEnabled: true, location: customStarting }
        );
        assert.deepEqual(
            nearby.effectiveStartingFilter(null, true, false),
            { filterEnabled: true, location: null }
        );
    } finally {
        app.dispose();
    }
});

test('previously added built-in catalogue stops remain visible in Trip stops as plain named stops when built-in locations are off', () => {
    const app = createApp();
    try {
        const nearby = app.load('src/lib/nearbyErrands.ts');
        const day = app.load('src/lib/dayStops.ts');
        app.data.addNearbyDayStop({ key: 'kmart-northland', name: 'Kmart — Northland', locationId: 'kmart-northland' }, []);
        const locations = nearby.activeLocations(app.data.readCustomLocations(), false);
        const locationById = new Map(locations.map(location => [location.id, location]));
        const added = (app.data.readNearbyDay().added ?? []).map(stop => {
            const location = stop.locationId ? locationById.get(stop.locationId) ?? null : null;
            return { key: stop.key, name: stop.name, location, distanceKm: null };
        });

        const plan = day.planDayStops({
            stops: [],
            errands: [],
            isLocationOptional: nearby.isLocationOptionalErrand,
            places: {},
            visits: {},
            order: [],
            added
        });
        assert.equal(plan.stops.length, 1);
        assert.deepEqual(plan.stops[0], {
            key: 'kmart-northland',
            name: 'Kmart — Northland',
            location: null,
            distanceKm: null,
            errands: [],
            returnVisit: false,
            added: true
        });
    } finally {
        app.dispose();
    }
});
