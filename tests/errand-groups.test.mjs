import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, merge, componentFunctions, transpile } from './helpers/app.mjs';

test('todos and subtodos in one list form one nearby pill with a limited inline preview, excluding untagged notes', () => {
    const app = createApp();
    try {
        const folder = app.data.createFolder('Errands', null);
        const list = app.data.createList('Shopping #supermarket', folder, 'plain');
        const first = app.data.createItem(list, 'Milk');
        app.data.createItem(list, 'Bread', null, first);
        app.data.createItem(list, 'Check\nopening hours');
        app.data.createItem(list, 'Untagged note', null, null, true);
        app.data.createItem(list, 'Untagged subnote', null, first, true);
        const completed = app.data.createItem(list, 'Already bought');
        app.data.updateItem(completed, { checked: true });
        const otherList = app.data.createList('Shopping #supermarket', folder, 'plain');
        app.data.createItem(otherList, 'Apples');
        const nearby = app.load('src/lib/nearbyErrands.ts');
        const { nearbyListPills } = app.load('src/lib/nearbyPills.ts');
        const { groupErrands } = app.load('src/lib/errandGroups.ts');
        const errands = nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders());
        const shop = { id: 'coles', name: 'Coles', tags: ['coles'], latitude: -37.8, longitude: 145 };
        const stops = nearby.nearbyStops([shop, { ...shop, id: 'coles-other' }], shop, 5, errands);
        const pills = nearbyListPills(stops, errands, 2);
        assert.equal(pills.length, 2, 'different list IDs remain separate even with identical names');
        const grouped = pills.find(pill => pill.list.id === list);
        assert.equal(grouped.errands.length, 3);
        assert.equal(grouped.name, 'Milk · Bread · +1 more');
        assert.deepEqual(grouped.tags, ['supermarket']);
        assert.equal(nearbyListPills(stops, errands, 3).find(pill => pill.list.id === list).name, 'Milk · Bread · Check opening hours');
        assert.deepEqual(nearbyListPills([], errands, 3), []);
        const rows = errands.map(errand => ({ errand, done: false }));
        assert.equal(groupErrands(rows).length, 2);
        assert.equal(groupErrands(rows)[0].rows[0], rows[0], 'grouping preserves task state and identity');
    } finally { app.dispose(); }
});

test('explicit bank errands stay separate from inherited general errands and can be paused individually', () => {
    const app = createApp();
    try {
        const folder = app.data.createFolder('Errands', null);
        const list = app.data.createList('Tasks #errand', folder, 'plain');
        const bank = app.data.createItem(list, 'Withdraw cash #bank');
        app.data.createItem(list, 'Post a letter');
        const nearby = app.load('src/lib/nearbyErrands.ts');
        const { nearbyListPills } = app.load('src/lib/nearbyPills.ts');
        const active = () => nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders())
            .filter(errand => !nearby.isErrandPaused(errand, [], app.data.readPausedErrandItemIds()));
        const pills = nearbyListPills([], active(), 3);
        assert.equal(pills.length, 2);
        assert.equal(pills[0].name, 'Withdraw cash #bank');
        assert.deepEqual(pills[0].tags, ['bank']);
        assert.equal(pills[1].name, 'Post a letter');
        assert.deepEqual(pills[1].tags, ['errand']);
        app.data.setErrandItemPaused(bank, true);
        assert.equal(nearbyListPills([], active(), 3)[0].name, 'Post a letter');
    } finally { app.dispose(); }
});

test('only inherited tasks share an errand across pills, checklist, stops and unmatched rows', () => {
    const app = createApp();
    try {
        const folder = app.data.createFolder('Errands', null);
        const list = app.data.createList('Shopping #supermarket', folder, 'plain');
        const milk = app.data.createItem(list, 'Milk');
        const bread = app.data.createItem(list, 'Bread');
        const bank = app.data.createItem(list, 'Deposit money $110 #bank');
        app.data.saveCustomLocation({ id: 'custom-court', name: 'Sample Court', tags: ['samplecourt'], latitude: -37.8, longitude: 145 });
        const bag = app.data.createItem(list, 'washing bag #samplecourt', null, null, true);
        const separate = app.data.createItem(list, 'Separate purchase #supermarket', null, milk);
        const unmatched = app.data.createItem(list, 'Far away #pharmacy');
        const nearby = app.load('src/lib/nearbyErrands.ts');
        const { nearbyListPills } = app.load('src/lib/nearbyPills.ts');
        const { groupErrands } = app.load('src/lib/errandGroups.ts');
        const errands = nearby.collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders());
        const shop = { id: 'shop', name: 'Shop', tags: ['supermarket'], latitude: -37.8, longitude: 145 };
        const court = { ...shop, id: 'court', name: 'Sample Court', tags: ['samplecourt'] };
        const stops = nearby.nearbyStops([shop, court], shop, 5, errands);
        const pills = nearbyListPills(stops, errands, 9);
        assert.equal(pills.length, 4);
        assert.equal(new Set(pills.map(pill => pill.id)).size, 4, 'same parent list uses unique UI keys');
        assert.deepEqual(pills.find(pill => pill.id === `list:${list}`).errands.map(errand => errand.item.id), [milk, bread]);
        for (const [id, tag] of [[bank, 'bank'], [bag, 'samplecourt'], [separate, 'supermarket']]) {
            const pill = pills.find(pill => pill.id === `item:${id}`);
            assert.deepEqual(pill.errands.map(errand => errand.item.id), [id]);
            assert.deepEqual(pill.tags, [tag]);
        }
        assert.ok(!pills.some(pill => pill.errands.some(errand => errand.item.id === unmatched)), 'nearby siblings do not pull in an unmatched explicitly tagged task');
        assert.equal(groupErrands(errands.map(errand => ({ errand }))).length, 5);
        assert.equal(groupErrands(stops.find(stop => stop.location.id === 'shop').errands.map(errand => ({ errand }))).length, 2);
        assert.deepEqual(groupErrands([{ errand: errands.find(errand => errand.item.id === unmatched) }]).map(group => group.id), [`item:${unmatched}`]);
        const bankOnly = nearbyListPills([], errands, 9);
        assert.deepEqual(bankOnly.map(pill => pill.id), [`item:${bank}`], 'a standalone match does not make its inherited siblings nearby');
    } finally { app.dispose(); }
});

test('group checkbox completes only its parent, preserves all child data, and keeps explicit errands through sync and undo', () => {
    const a = createApp(), b = createApp();
    try {
        const folder = a.data.createFolder('Errands', null);
        const list = a.data.createList('Shopping #supermarket', folder, 'plain');
        const milk = a.data.createItem(list, 'Milk');
        a.data.createItem(list, 'Bread', null, milk);
        a.data.createItem(list, 'Voucher', null, null, true);
        const bank = a.data.createItem(list, 'Deposit money $110 #bank');
        a.data.saveCustomLocation({ id: 'custom-court', name: 'Sample Court', tags: ['samplecourt'], latitude: -37.8, longitude: 145 });
        const bag = a.data.createItem(list, 'washing bag #samplecourt', null, null, true);
        const done = a.data.createItem(list, 'Already done #bank');
        const box = a.data.addFolderCheckbox(folder, 'Finished');
        a.data.setItemCheckboxState(done, box, true);
        const another = a.data.createList('Other #supermarket', folder, 'plain');
        const other = a.data.createItem(another, 'Apples');
        const before = a.data.readAllItems();
        merge(a.doc, b.doc);
        const collect = app => app.load('src/lib/nearbyErrands.ts').collectErrands(app.data.readAllItems(), app.data.readLists(), app.data.readFolders());
        const originalIds = collect(a).map(errand => errand.item.id);
        const handler = new Function('updateList', 'commitState', transpile(componentFunctions('src/lib/components/NearbyErrandsScreen.svelte', ['setGroupDone'])) + '\nreturn setGroupDone;')(a.data.updateList, a.store.commitState);
        a.store.getUndoManager().clear();
        handler(list, true);
        assert.equal(a.data.readLists().find(entry => entry.id === list).done, true);
        assert.equal(a.data.readLists().find(entry => entry.id === another).done, false);
        assert.deepEqual(a.data.readAllItems(), before, 'neither checkbox maps nor any other item data changes');
        assert.deepEqual(collect(a).map(errand => errand.item.id), [bank, bag, other]);
        assert.equal(a.store.getUndoCount(), 1);
        merge(a.doc, b.doc);
        assert.deepEqual(b.data.readAllItems(), before);
        assert.deepEqual(collect(b).map(errand => errand.item.id), [bank, bag, other]);
        a.store.undoLastAction();
        assert.deepEqual(collect(a).map(errand => errand.item.id), originalIds, 'undo restores the inherited group');
        assert.deepEqual(a.data.readAllItems(), before);
        handler(list, true);
        handler(list, false);
        assert.deepEqual(collect(a).map(errand => errand.item.id), originalIds, 'unchecking the parent restores inherited tasks');
        a.store.createCommit('Original group');
        a.store.viewCommit(a.store.readCommits()[0].id);
        handler(list, true);
        assert.equal(a.data.readLists().find(entry => entry.id === list).done, false, 'history disables the group checkbox');
        a.store.exitCommitView();
        a.data.updateFolder(folder, { archived: true });
        assert.deepEqual(collect(a), [], 'explicit errands still respect archived parents');
    } finally { a.dispose(); b.dispose(); }
});

test('preview limit syncs and survives backups, undo and history with validated imports', () => {
    const a = createApp(), b = createApp();
    try {
        assert.equal(a.data.readNearbyPreviewLimit(), 3);
        a.data.saveNearbyPreviewLimit(5);
        merge(a.doc, b.doc);
        assert.equal(b.data.readNearbyPreviewLimit(), 5);
        const backup = JSON.parse(JSON.stringify(a.data.exportBackup()));
        assert.equal(backup.nearbyPreviewLimit, 5);
        a.store.getUndoManager().clear();
        a.data.saveNearbyPreviewLimit(2);
        a.store.undoLastAction();
        assert.equal(a.data.readNearbyPreviewLimit(), 5);
        a.store.createCommit('Five items');
        a.data.saveNearbyPreviewLimit(2);
        a.store.viewCommit(a.store.readCommits()[0].id);
        assert.equal(a.data.readNearbyPreviewLimit(), 5);
        assert.throws(() => a.data.saveNearbyPreviewLimit(4), /read-only/);
        a.store.exitCommitView();
        for (const invalid of [0, 51, 1.5, NaN, '3', null]) {
            assert.throws(() => a.data.saveNearbyPreviewLimit(invalid), /Invalid nearby preview limit/);
            assert.throws(() => a.data.importBackup({ ...backup, nearbyPreviewLimit: invalid }, 'replace'), /Invalid nearby preview limit/);
            assert.equal(a.data.readNearbyPreviewLimit(), 2);
        }
        a.data.importBackup(backup, 'replace');
        assert.equal(a.data.readNearbyPreviewLimit(), 5);
        assert.throws(() => a.data.saveNearbyPreviewLimit(10), /Invalid nearby preview limit/);
        a.data.importBackup({ ...backup, nearbyPreviewLimit: 50 }, 'replace');
        assert.equal(a.data.readNearbyPreviewLimit(), 9);
        assert.equal(a.data.exportBackup().nearbyPreviewLimit, 9);
        a.data.importBackup(backup, 'replace');
        const legacy = { ...backup }; delete legacy.nearbyPreviewLimit;
        a.data.importBackup(legacy, 'merge');
        assert.equal(a.data.readNearbyPreviewLimit(), 5);
        a.data.importBackup(legacy, 'replace');
        assert.equal(a.data.readNearbyPreviewLimit(), 3);
    } finally { a.dispose(); b.dispose(); }
});

test('stop pills keep hashtags while stripping refs, URLs and line breaks, de-duplicated with links to their errands', async () => {
    const { cleanErrandName, stopErrandNames, stopPillErrands } = await import('../src/lib/errandGroups.ts');
    assert.equal(cleanErrandName('Buy milk #coles'), 'Buy milk #coles');
    assert.equal(cleanErrandName('Move marker from #home to #office https://example.com [[item:1]]'), 'Move marker from #home to #office');
    assert.equal(cleanErrandName('Return the broken kettle to the shop'), 'Return the broken kettle to the shop');
    assert.equal(cleanErrandName('Pick up #2 parcel\nat counter'), 'Pick up #2 parcel at counter');
    const errand = (id, name) => ({ item: { id, name }, list: { id: 'list-1', name: 'Shopping' } });
    const milk1 = errand('1', 'Milk');
    const bread = errand('2', 'Bread #coles');
    const milk2 = errand('3', 'Milk');
    const linkOnly = errand('4', 'https://example.com [[item:1]]');
    assert.deepEqual(stopErrandNames([milk1, bread, milk2, linkOnly]), ['Milk', 'Bread #coles']);
    assert.deepEqual(stopPillErrands([milk1, bread, milk2, linkOnly]), [
        { name: 'Milk', errand: milk1 },
        { name: 'Bread #coles', errand: bread },
    ]);
    assert.deepEqual(stopErrandNames([]), []);
    assert.deepEqual(stopPillErrands([]), []);
});

test('dont-group-tasks defaults to true, syncs, survives backups and keeps inherited tasks separate across pills, groups and trip stops reports', () => {
    const a = createApp(), b = createApp();
    try {
        assert.equal(a.data.readNearbyDontGroupTasks(), true, 'ungrouped mode is on by default');
        const folder = a.data.createFolder('Errands', null);
        const list = a.data.createList('13/11/26, 10:32 #errand', folder, 'plain');
        const nordli = a.data.createItem(list, 'Nordli - 2 items pickup from #richmond');
        const tarp = a.data.createItem(list, 'Polytuf 3.0 x 3.6m Heavy Duty Tarpaulin $40 #bunnings');
        const nearby = a.load('src/lib/nearbyErrands.ts');
        const { nearbyListPills } = a.load('src/lib/nearbyPills.ts');
        const { groupErrands } = a.load('src/lib/errandGroups.ts');
        const { tripStopsReportLines } = a.load('src/lib/tripStopsReport.ts');
        const errands = nearby.collectErrands(a.data.readAllItems(), a.data.readLists(), a.data.readFolders(), false, []);

        // Ungrouped (default setting ON -> groupInherited = false): each inherited task gets its own pill, group and report count.
        const ungroupedPills = nearbyListPills([], errands, 3, false, !a.data.readNearbyDontGroupTasks());
        assert.deepEqual(ungroupedPills.map(pill => pill.id), [`item:${nordli}`, `item:${tarp}`]);
        assert.deepEqual(ungroupedPills.map(pill => pill.name), [
            'Nordli - 2 items pickup from #richmond',
            'Polytuf 3.0 x 3.6m Heavy Duty Tarpaulin $40 #bunnings'
        ]);
        assert.deepEqual(groupErrands(errands.map(errand => ({ errand })), false).map(group => group.id), [`item:${nordli}`, `item:${tarp}`]);
        const reportPlan = { stops: [{ key: 'place:bunnings', name: 'Bunnings', location: null, distanceKm: null, errands, returnVisit: false, added: false }], needsPlace: [], unavailable: [] };
        assert.equal(tripStopsReportLines(reportPlan, false)[0].count, 2);
        assert.equal(tripStopsReportLines(reportPlan, true)[0].count, 1);

        // Turning the setting off syncs across peers, groups inherited tasks again, and survives backup/restore.
        a.data.saveNearbyDontGroupTasks(false);
        merge(a.doc, b.doc);
        assert.equal(b.data.readNearbyDontGroupTasks(), false);
        const groupedPills = nearbyListPills([], errands, 3, false, !a.data.readNearbyDontGroupTasks());
        assert.deepEqual(groupedPills.map(pill => pill.id), [`list:${list}`]);

        const backup = JSON.parse(JSON.stringify(a.data.exportBackup()));
        assert.equal(backup.nearbyDontGroupTasks, false);
        a.store.getUndoManager().clear();
        a.data.saveNearbyDontGroupTasks(true);
        a.store.undoLastAction();
        assert.equal(a.data.readNearbyDontGroupTasks(), false);
        a.store.createCommit('Grouped');
        a.data.saveNearbyDontGroupTasks(true);
        a.store.viewCommit(a.store.readCommits()[0].id);
        assert.equal(a.data.readNearbyDontGroupTasks(), false);
        assert.throws(() => a.data.saveNearbyDontGroupTasks(true), /read-only/);
        a.store.exitCommitView();

        for (const invalid of ['true', 1, null, {}]) {
            assert.throws(() => a.data.saveNearbyDontGroupTasks(invalid), /Invalid nearby task grouping setting/);
            assert.throws(() => a.data.importBackup({ ...backup, nearbyDontGroupTasks: invalid }, 'replace'), /Invalid nearby task grouping setting/);
        }
        a.data.importBackup(backup, 'replace');
        assert.equal(a.data.readNearbyDontGroupTasks(), false);
        const legacy = { ...backup }; delete legacy.nearbyDontGroupTasks;
        a.data.importBackup(legacy, 'merge');
        assert.equal(a.data.readNearbyDontGroupTasks(), false, 'merge keeps existing setting when legacy backup omits it');
        a.data.importBackup(legacy, 'replace');
        assert.equal(a.data.readNearbyDontGroupTasks(), true, 'replace restores ON default when legacy backup omits it');
    } finally { a.dispose(); b.dispose(); }
});
