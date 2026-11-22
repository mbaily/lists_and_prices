import type { Errand } from './nearbyErrands';
import type { ListMeta } from './data';
import { extractTags } from './tags';

/** Only tasks using inherited tags share their parent list's errand. */
export function errandGroupId(errand: Errand): string {
    const inheritsListTags = errand.inheritsListTags ?? !extractTags(errand.item.name).length;
    return inheritsListTags ? `list:${errand.list.id}` : `item:${errand.item.id}`;
}

export function groupErrands<T extends { errand: Errand }>(rows: readonly T[]): { id: string; list: ListMeta; rows: T[] }[] {
    const groups = new Map<string, { id: string; list: ListMeta; rows: T[] }>();
    for (const row of rows) {
        const id = errandGroupId(row.errand);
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

/** An errand name for a one-line stop pill: no hashtags, refs, URLs or line breaks. */
export function cleanErrandName(name: string): string {
    return name.replace(/\[\[[^\]]*\]\]|https?:\/\/\S+/g, ' ')
        .split(/\s+/).filter(word => word && !/^#(?!\d+$)\w+$/.test(word)).join(' ');
}

/** De-duplicated errand names for the rearrange-view stop pills; CSS shortens them to fit. */
export function stopErrandNames(errands: readonly Errand[]): string[] {
    return [...new Set(errands.map(errand => cleanErrandName(errand.item.name)).filter(Boolean))];
}
