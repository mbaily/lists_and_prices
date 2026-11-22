/** Shared by clipboard imports and the task API. Matching is case-sensitive. */
export function importNameKey(name: string): string {
	const trimmed = name.trim();
	// Preserve inline tags, URL fragments, and names consisting only of tags.
	// All-digit tokens like #1 are numbers, not tags, so they stay in the key.
	return trimmed.replace(/(?:\s+#(?!\d+(?!\w))\w+)+$/, '').trimEnd() || trimmed;
}
