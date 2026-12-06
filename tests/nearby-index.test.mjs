import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createApp, componentFunctions, transpile, root } from './helpers/app.mjs';

test('buildNearbyIndex orders sections top-to-bottom and includes optional sections only when non-empty', () => {
    const app = createApp();
    try {
        const { buildNearbyIndex } = app.load('src/lib/nearbyIndex.ts');
        const minimal = buildNearbyIndex({
            needsPlace: 0,
            stops: 2,
            tasks: 4,
            paused: 0,
            hasPaused: false,
            alternatives: 0,
            locations: 1,
            locationFree: 2
        });
        assert.deepEqual(minimal, [
            { id: 'nearby', label: 'Top' },
            { id: 'filter', label: 'Filter' },
            { id: 'trip-stops', label: 'Trip stops (2)' },
            { id: 'tasks', label: 'Tasks (4)' },
            { id: 'locations', label: 'Locations (1)' },
            { id: 'location-free', label: 'Location-free (2)' },
            { id: 'hashtags', label: 'Hashtags' },
            { id: 'settings', label: 'Settings' }
        ]);

        const full = buildNearbyIndex({
            needsPlace: 3,
            stops: 1,
            tasks: 5,
            paused: 2,
            hasPaused: true,
            alternatives: 4,
            locations: 0,
            locationFree: 3
        });
        assert.deepEqual(full.map(item => item.id), [
            'nearby', 'filter', 'choose-place', 'trip-stops', 'tasks',
            'paused', 'alternatives', 'locations', 'location-free', 'hashtags', 'settings'
        ]);
        assert.equal(full[2].label, 'Choose place (3)');
        assert.equal(full[5].label, 'Paused (2)');
        assert.equal(full[6].label, 'Alternatives (4)');
    } finally {
        app.dispose();
    }
});

test('activeNearbySection tracks scroll position and picks the last section at the bottom', () => {
    const app = createApp();
    try {
        const { buildNearbyIndex, activeNearbySection } = app.load('src/lib/nearbyIndex.ts');
        const items = buildNearbyIndex({
            needsPlace: 1, stops: 2, tasks: 3, paused: 0, hasPaused: false, alternatives: 0, locations: 1, locationFree: 2
        });
        assert.equal(activeNearbySection(items, { nearby: 0, filter: 120, 'choose-place': 300, 'trip-stops': 280 }, false), 'nearby');
        assert.equal(activeNearbySection(items, { nearby: -200, filter: -40, 'choose-place': 20, 'trip-stops': 180, tasks: 500 }, false), 'choose-place');
        assert.equal(activeNearbySection(items, { nearby: -600, filter: -450, 'choose-place': -300, 'trip-stops': -150, tasks: 10 }, false), 'tasks');
        assert.equal(activeNearbySection(items, { nearby: -900, hashtags: 400, settings: 500 }, true), 'settings');
    } finally {
        app.dispose();
    }
});

test('jumpToSection, editLocation and selectTag auto-open sections and jump immediately without smooth scroll', async () => {
    const screenSource = readFileSync(path.join(root, 'src/lib/components/NearbyErrandsScreen.svelte'), 'utf8');
    assert.ok(!screenSource.includes("behavior: 'smooth'"), 'NearbyErrandsScreen must jump immediately without smooth scroll');
    assert.ok(!screenSource.includes('<header>'), 'Top bar is replaced by the single icon index bar');
    assert.ok(screenSource.includes('class="top-index-bar"'), 'Single top index bar renders back button and icon pills');

    const focused = [];
    const chipScrolls = [];
    const makeEl = (top) => ({ getBoundingClientRect: () => ({ top }) });
    const state = {
        mainEl: { scrollTop: 500, getBoundingClientRect: () => ({ top: 100 }) },
        indexBarEl: {
            querySelector: (selector) => ({
                scrollIntoView: (opts) => chipScrolls.push([selector, opts])
            })
        },
        nearbySectionEl: makeEl(100),
        filterSectionEl: makeEl(250),
        choosePlaceEl: makeEl(400),
        todaysStopsEl: makeEl(380),
        tasksSectionEl: makeEl(700),
        pausedSectionEl: makeEl(900),
        alternativesSectionEl: makeEl(1000),
        locationsSectionEl: makeEl(1150),
        locationFormEl: makeEl(1180),
        locationNameInput: { focus: (opts) => focused.push(opts) },
        locationFreeSectionEl: makeEl(1400),
        availableTagsSectionEl: makeEl(1600),
        settingsSectionEl: makeEl(1800),
        tagLocationsPanel: makeEl(1680),
        showPaused: false,
        showAlternatives: false,
        showLocations: false,
        showLocationFree: false,
        showAvailableTags: false,
        showSettings: false,
        activeSection: 'nearby',
        highlightedTarget: null,
        highlightTimer: null,
        suppressSpyUntil: 0,
        selectedTag: null,
        editingId: null, name: '', address: '', tags: '', startingPoint: false, latitude: '', longitude: '', formError: '',
        tick: async () => {},
        queueMicrotask: (fn) => fn(),
        setTimeout: () => 1,
        clearTimeout: () => {}
    };
    const code = componentFunctions('src/lib/components/NearbyErrandsScreen.svelte', [
        'pulseHighlight', 'jumpToElement', 'scrollIndexChipIntoView', 'sectionElement', 'jumpToSection', 'jumpToTop', 'editLocation', 'selectTag'
    ]);
    const handlers = new Function('state', `with(state) { ${transpile(code)}; return { jumpToSection, jumpToTop, editLocation, selectTag }; }`)(state);

    await handlers.jumpToSection('locations');
    assert.equal(state.showLocations, true);
    assert.equal(state.activeSection, 'locations');
    assert.equal(state.highlightedTarget, 'locations');
    assert.equal(state.mainEl.scrollTop, 1150 - 100 + 500 - 8);
    assert.deepEqual(chipScrolls.at(-1), ['[data-index-id="locations"]', { block: 'nearest', inline: 'nearest', behavior: 'instant' }]);

    await handlers.jumpToSection('location-free');
    assert.equal(state.showLocationFree, true);
    assert.equal(state.activeSection, 'location-free');

    const beforeSettingsScroll = state.mainEl.scrollTop;
    await handlers.jumpToSection('settings');
    assert.equal(state.showSettings, true);
    assert.equal(state.activeSection, 'settings');
    assert.equal(state.highlightedTarget, 'settings');
    assert.equal(state.mainEl.scrollTop, 1800 - 100 + beforeSettingsScroll - 8);

    await handlers.editLocation({ id: 'custom-1', name: 'Local Shop', address: '1 Main St', tags: ['shop'], latitude: -37.8, longitude: 144.9, startingPoint: true });
    assert.equal(state.editingId, 'custom-1');
    assert.equal(state.name, 'Local Shop');
    assert.equal(state.highlightedTarget, 'location-form');
    assert.deepEqual(focused, [{ preventScroll: true }]);

    await handlers.selectTag('shop');
    assert.equal(state.selectedTag, 'shop');
    assert.equal(state.showAvailableTags, true);
    assert.equal(state.highlightedTarget, 'tag-locations');

    handlers.jumpToTop();
    assert.equal(state.mainEl.scrollTop, 0);
    assert.equal(state.activeSection, 'nearby');
});

test('return snapshot restores Trip stops scroll position and view mode only when armed by the car return icon', () => {
    const app = createApp();
    try {
        const index = app.load('src/lib/nearbyIndex.ts');
        const snapshot = {
            scrollTop: 540,
            rearrangeView: false,
            activeSection: 'trip-stops',
            stopKey: 'place:northland',
            openDetails: { paused: false, alternatives: false, locations: false, locationFree: false, availableTags: false }
        };

        // Saving without arming does not restore on a fresh open.
        index.saveNearbyReturnSnapshot(snapshot);
        assert.equal(index.consumeNearbyReturnSnapshot(), null);

        // Arming restores once, then clears.
        index.saveNearbyReturnSnapshot(snapshot);
        index.armNearbyReturnSnapshot();
        assert.deepEqual(index.consumeNearbyReturnSnapshot(), snapshot);
        assert.equal(index.consumeNearbyReturnSnapshot(), null);

        // Explicit clear discards an armed snapshot.
        index.saveNearbyReturnSnapshot(snapshot);
        index.armNearbyReturnSnapshot();
        index.clearNearbyReturnSnapshot();
        assert.equal(index.consumeNearbyReturnSnapshot(), null);

        // Verify restoreReturnScroll restores exact scrollTop when stop is visible, and jumps to stop if it shifted off-screen.
        let stopRect = { top: 200, bottom: 320 };
        const stopEl = { dataset: { stopKey: 'place:northland' }, getBoundingClientRect: () => stopRect };
        const state = {
            mainEl: {
                scrollTop: 0,
                scrollHeight: 1500,
                clientHeight: 600,
                getBoundingClientRect: () => ({ top: 48, bottom: 648 }),
                querySelectorAll: () => [stopEl]
            },
            indexBarEl: { querySelector: () => ({ scrollIntoView: () => {} }) },
            todaysStopsEl: { getBoundingClientRect: () => ({ top: 400 }) },
            activeSection: 'nearby'
        };
        const code = componentFunctions('src/lib/components/NearbyErrandsScreen.svelte', ['jumpToElement', 'scrollIndexChipIntoView', 'restoreReturnScroll']);
        const { restoreReturnScroll } = new Function('state', `with(state) { ${transpile(code)}; return { restoreReturnScroll }; }`)(state);

        restoreReturnScroll(snapshot);
        assert.equal(state.mainEl.scrollTop, 540, 'keeps exact scrollTop when the stop is still visible');
        assert.equal(state.activeSection, 'trip-stops');

        // If items changed so the stop shifted off-screen below the viewport, jump straight to that stop.
        stopRect = { top: 900, bottom: 1020 };
        restoreReturnScroll(snapshot);
        assert.equal(state.mainEl.scrollTop, 900 - 48 + 540 - 8, 'jumps to the stop when it moved out of view');
    } finally {
        app.dispose();
    }
});

test('rearrange stop pill right-edge toggle and expand-all toggle expand to full text and collapse back to 2 rows', async () => {
    const state = {
        expandedStopKeys: {},
        dayPlan: { stops: [{ key: 'place:hawker st' }, { key: 'custom-shop' }] },
        get allStopPillsExpanded() {
            return this.dayPlan.stops.length > 0 && this.dayPlan.stops.every(stop => this.expandedStopKeys[stop.key] === true);
        }
    };
    const code = componentFunctions('src/lib/components/NearbyErrandsScreen.svelte', ['toggleStopPillExpanded', 'toggleAllStopPillsExpanded']);
    const { toggleStopPillExpanded, toggleAllStopPillsExpanded } = new Function('state', `with(state) { ${transpile(code)}; return { toggleStopPillExpanded, toggleAllStopPillsExpanded }; }`)(state);

    toggleStopPillExpanded('place:hawker st');
    assert.equal(state.expandedStopKeys['place:hawker st'], true);
    assert.equal(state.allStopPillsExpanded, false);

    // Expanding all when partially expanded expands every stop pill.
    toggleAllStopPillsExpanded();
    assert.deepEqual(state.expandedStopKeys, { 'place:hawker st': true, 'custom-shop': true });
    assert.equal(state.allStopPillsExpanded, true);

    // Toggling again when all expanded contracts all back to 2 rows.
    toggleAllStopPillsExpanded();
    assert.deepEqual(state.expandedStopKeys, {});
    assert.equal(state.allStopPillsExpanded, false);

    toggleStopPillExpanded('place:hawker st');
    toggleStopPillExpanded('place:hawker st');
    assert.equal(state.expandedStopKeys['place:hawker st'], false);

    // Verify StopPillText.fit skips truncation and clears fixed width when expanded.
    let fitTwoLinesCalled = 0;
    const textEl = { style: { width: '320px' }, offsetHeight: 80 };
    const pillState = {
        run: 0,
        lastWidth: 0,
        shown: [],
        expanded: true,
        name: 'Hawker St',
        count: 2,
        errands: [
            { name: 'Tomorrow, Get in bins at', errand: { item: { name: 'Tomorrow, Get in bins at #hawkerst' } } },
            { name: 'Move 1 Sharpie Extra Fine marker from to', errand: { item: { name: 'Move 1 Sharpie Extra Fine marker from #home to #office' } } }
        ],
        box: {
            firstElementChild: textEl,
            clientWidth: 280,
            querySelector: () => { throw new Error('must not measure or truncate when expanded'); }
        },
        tick: async () => {},
        fitTwoLines: () => { fitTwoLinesCalled++; },
        fitErrandTexts: () => { throw new Error('must not shorten errands when expanded'); },
        measurer: () => () => 10,
        getComputedStyle: () => ({ lineHeight: '20px', fontSize: '14px' })
    };
    const fitCode = componentFunctions('src/lib/components/StopPillText.svelte', ['fit']);
    const { fit } = new Function('state', `with(state) { ${transpile(fitCode)}; return { fit }; }`)(pillState);
    await fit();
    assert.equal(textEl.style.width, '');
    assert.equal(fitTwoLinesCalled, 0);
    assert.deepEqual(pillState.shown.map(item => item.text), [
        'Tomorrow, Get in bins at #hawkerst',
        'Move 1 Sharpie Extra Fine marker from #home to #office'
    ]);

    const pillSource = readFileSync(path.join(root, 'src/lib/components/StopPillText.svelte'), 'utf8');
    assert.ok(!pillSource.includes('<button'), 'StopPillText uses inline <a> elements instead of atomic <button> boxes so errands word-wrap without forced newlines');
});
