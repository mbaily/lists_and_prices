import { normalizeLocationTag, validCoordinates, type RetailLocation } from './retailLocations';

export type CustomLocationInput = {
    name: string;
    tags: string[];
    latitude: number;
    longitude: number;
    address?: string;
    startingPoint?: boolean;
};

/** Format user-saved custom locations as readable key-value blocks separated by blank lines. */
export function formatCustomLocationsText(locations: readonly RetailLocation[]): string {
    const sorted = [...locations].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return sorted.map(location => {
        const lines = [
            `Name: ${location.name}`,
            `Tags: ${location.tags.map(tag => '#' + normalizeLocationTag(tag)).join(' ')}`,
            `Coords: ${location.latitude}, ${location.longitude}`,
        ];
        if (location.address?.trim()) lines.push(`Address: ${location.address.trim()}`);
        if (location.startingPoint === true) lines.push('Starting point: yes');
        return lines.join('\n');
    }).join('\n\n');
}

function parseNumber(raw: string): number {
    return Number(raw.trim().replace(/\u2212/g, '-'));
}

function parseBoolean(raw: string, label: string): boolean {
    const value = raw.trim().toLowerCase();
    if (['yes', 'true', 'on', '1'].includes(value)) return true;
    if (['no', 'false', 'off', '0'].includes(value)) return false;
    throw new Error(`${label}: Starting point must be yes or no.`);
}

/** Parse readable key-value blocks into validated custom location inputs. */
export function parseCustomLocationsText(text: string): CustomLocationInput[] {
    const normalized = text.replace(/\r\n?/g, '\n').trim();
    if (!normalized) return [];
    const blocks = normalized.split(/\n[ \t]*\n+/).map(block =>
        block.split('\n').map(line => line.trim()).filter(Boolean)
    ).filter(lines => lines.length > 0);

    const results: CustomLocationInput[] = [];
    const seenNames = new Set<string>();

    blocks.forEach((lines, index) => {
        let name = '';
        let tagsRaw: string | null = null;
        let coordsRaw: string | null = null;
        let latRaw: string | null = null;
        let lonRaw: string | null = null;
        let address = '';
        let startingPoint = false;

        const label = () => name ? `Location ${index + 1} ("${name}")` : `Location ${index + 1}`;

        for (const line of lines) {
            const colon = line.indexOf(':');
            if (colon <= 0) {
                throw new Error(`${label()}: expected "Field: value" on line "${line}".`);
            }
            const key = line.slice(0, colon).trim().toLowerCase().replace(/\s+/g, ' ');
            const value = line.slice(colon + 1).trim();
            if (key === 'name') {
                name = value;
            } else if (key === 'tags' || key === 'tag' || key === 'hashtags') {
                tagsRaw = value;
            } else if (key === 'coords' || key === 'coordinates' || key === 'lat/lon') {
                coordsRaw = value;
            } else if (key === 'latitude' || key === 'lat') {
                latRaw = value;
            } else if (key === 'longitude' || key === 'lon' || key === 'lng') {
                lonRaw = value;
            } else if (key === 'address') {
                address = value;
            } else if (key === 'starting point' || key === 'starting' || key === 'start') {
                startingPoint = parseBoolean(value, label());
            } else {
                throw new Error(`${label()}: unknown field "${line.slice(0, colon).trim()}". Use Name, Tags, Coords, Address, or Starting point.`);
            }
        }

        if (!name) throw new Error(`Location ${index + 1}: missing Name.`);
        const nameKey = name.toLowerCase();
        if (seenNames.has(nameKey)) throw new Error(`${label()}: duplicate location name "${name}".`);
        seenNames.add(nameKey);

        const tags = [...new Set((tagsRaw ?? '').split(/[\s,]+/).filter(Boolean).map(normalizeLocationTag))];
        if (tags.length === 0) throw new Error(`${label()}: missing Tags.`);
        for (const tag of tags) {
            if (!/^\w+$/.test(tag)) throw new Error(`${label()}: invalid tag "#${tag}". Use letters, numbers or underscores.`);
        }

        let latitude = NaN;
        let longitude = NaN;
        if (coordsRaw !== null) {
            const parts = coordsRaw.split(/[\s,]+/).filter(Boolean);
            if (parts.length !== 2) throw new Error(`${label()}: Coords must be "latitude, longitude".`);
            latitude = parseNumber(parts[0]);
            longitude = parseNumber(parts[1]);
        } else if (latRaw !== null && lonRaw !== null) {
            latitude = parseNumber(latRaw);
            longitude = parseNumber(lonRaw);
        } else {
            throw new Error(`${label()}: missing Coords (expected "latitude, longitude").`);
        }
        if (!validCoordinates({ latitude, longitude })) {
            throw new Error(`${label()}: Coords must be a latitude from −90 to 90 and longitude from −180 to 180.`);
        }

        const entry: CustomLocationInput = { name, tags, latitude, longitude, startingPoint };
        if (address) entry.address = address;
        results.push(entry);
    });

    return results;
}
