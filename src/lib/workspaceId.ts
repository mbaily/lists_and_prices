export const DEFAULT = 'default';
export const DIRECTORY = 'directory';

export function isWorkspaceId(id: unknown): id is string {
	return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
}

// A colon cannot occur in an account name. Keep the legacy key for Default.
export function roomName(username: string, id = DEFAULT) {
	if (id === DEFAULT) return `pnl-${username}`;
	if (id !== DIRECTORY && !isWorkspaceId(id)) throw new Error('Invalid document ID');
	return `pnl-${username}:${id}`;
}
