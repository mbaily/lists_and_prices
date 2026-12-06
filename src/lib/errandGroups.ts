import type { Errand } from './nearbyErrands';
import type { ListMeta } from './data';
import { extractTags } from './tags';

/** Only tasks using inherited tags share their parent list's errand, unless grouping is disabled. */
export function errandGroupId(errand: Errand, groupInherited = true): string {
    if (!groupInherited) return `item:${errand.item.id}`;
    const inheritsListTags = errand.inheritsListTags ?? !extractTags(errand.item.name).length;
    return inheritsListTags ? `list:${errand.list.id}` : `item:${errand.item.id}`;
}

export function groupErrands<T extends { errand: Errand }>(rows: readonly T[], groupInherited = true): { id: string; list: ListMeta; rows: T[] }[] {
    const groups = new Map<string, { id: string; list: ListMeta; rows: T[] }>();
    for (const row of rows) {
        const id = errandGroupId(row.errand, groupInherited);
        let group = groups.get(id);
        if (!group) {
            group = { id, list: row.errand.list, rows: [] };
            groups.set(id, group);
        }
        group.rows.push(row);
    }
    return [...groups.values()];
}

export function errandPreview(errands: readonly Errand[], limit: number): string {
    const names = errands.slice(0, limit).map(errand => errand.item.name
        .replace(/\s+/g, ' ').trim()).filter(Boolean);
    const remaining = errands.length - Math.min(errands.length, limit);
    return names.join(' · ') + (remaining > 0 ? ` · +${remaining} more` : '');
}

/** An errand name for a stop pill: keeps hashtags, removes refs, URLs and line breaks. */
export function cleanErrandName(name: string): string {
    return name.replace(/\[\[[^\]]*\]\]|https?:\/\/\S+/g, ' ')
        .replace(/\s+/g, ' ').trim();
}

export interface StopPillErrand {
    name: string;
    errand: Errand;
}

/** De-duplicated errand names with their first matching errand for rearrange-view stop pills. */
export function stopPillErrands(errands: readonly Errand[]): StopPillErrand[] {
    const seen = new Set<string>();
    const entries: StopPillErrand[] = [];
    for (const errand of errands) {
        const name = cleanErrandName(errand.item.name);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        entries.push({ name, errand });
    }
    return entries;
}

/** De-duplicated errand names for the rearrange-view stop pills; CSS shortens them to fit. */
export function stopErrandNames(errands: readonly Errand[]): string[] {
    return stopPillErrands(errands).map(entry => entry.name);
}
