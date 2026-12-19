/**
 * User settings persisted to localStorage.
 * Svelte 5 runes-based reactive state.
 */
import { auth } from './auth.svelte';
import { restoreSavedSearches, type SavedSearch } from './homeSearch';

const SETTINGS_KEY = 'pnl_settings';

function settingsKey(): string {
	const user = typeof localStorage !== 'undefined' && auth.username ? auth.username : '_guest';
	return `${SETTINGS_KEY}:${user}`;
}

interface Settings {
	currency: string;
	theme: 'light' | 'dark';
	handedness: 'left' | 'right';
	addItemPosition: 'bottom' | 'top';
	addListPosition: 'bottom' | 'top';
	parentHerePosition: 'bottom' | 'top';
	reportFontSize: number;
	itemSpacing: number;
	keybindings: Record<string, string>;
	favouritesCollapsed: boolean;
	quickListFolderId: string | null;
	quickListName: string;
	showNearbyReturnLink: boolean;
	useBuiltInMelbourneLocations: boolean;
	nearbyStartSection: 'nearby' | 'trip-stops';
	/** Legacy: saved searches from before they synced. Moved into the document on load, then emptied. */
	savedSearches: SavedSearch[];
}

export const DEFAULT_KEYBINDINGS: Record<string, string> = {
	'upOneLevel': 'Escape',
	'up': 'Up',
	'down': 'Down',
	'open': 'Enter',
};

function loadSettings(): Settings {
	if (typeof localStorage === 'undefined') return { currency: '$', theme: 'light', handedness: 'right', addItemPosition: 'bottom', addListPosition: 'bottom', parentHerePosition: 'bottom', reportFontSize: 14, itemSpacing: 8, keybindings: { ...DEFAULT_KEYBINDINGS }, favouritesCollapsed: false, quickListFolderId: null, quickListName: 'Quick List', showNearbyReturnLink: true, useBuiltInMelbourneLocations: false, nearbyStartSection: 'nearby', savedSearches: [] };
	try {
		const saved = JSON.parse(localStorage.getItem(settingsKey()) ?? 'null');
		if (typeof saved === 'object' && saved !== null && !Array.isArray(saved)) {
			return { currency: '$', theme: 'light' as const, handedness: 'right' as const, addItemPosition: 'bottom' as const, addListPosition: 'bottom' as const, parentHerePosition: 'bottom' as const, reportFontSize: 14, itemSpacing: 8, favouritesCollapsed: false, quickListFolderId: null, quickListName: 'Quick List', showNearbyReturnLink: true, ...saved, useBuiltInMelbourneLocations: typeof saved.useBuiltInMelbourneLocations === 'boolean' ? saved.useBuiltInMelbourneLocations : false, nearbyStartSection: saved.nearbyStartSection === 'trip-stops' ? 'trip-stops' : 'nearby', keybindings: { ...DEFAULT_KEYBINDINGS, ...(saved.keybindings || {}) }, savedSearches: restoreSavedSearches(saved.savedSearches) };
		}
	} catch { /* fall through */ }
	// No saved settings — detect OS preference rather than hardcoding light
	const prefersDark =
		typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
	return { currency: '$', theme: prefersDark ? 'dark' : 'light', handedness: 'right', addItemPosition: 'bottom', addListPosition: 'bottom', parentHerePosition: 'bottom', reportFontSize: 14, itemSpacing: 8, keybindings: { ...DEFAULT_KEYBINDINGS }, favouritesCollapsed: false, quickListFolderId: null, quickListName: 'Quick List', showNearbyReturnLink: true, useBuiltInMelbourneLocations: false, nearbyStartSection: 'nearby', savedSearches: [] };
}

function saveSettings(s: Settings) {
	if (typeof localStorage !== 'undefined') {
		localStorage.setItem(settingsKey(), JSON.stringify(s));
	}
}

export const settings = $state<Settings>(loadSettings());

export function updateSettings(patch: Partial<Settings>) {
	saveSettings({ ...settings, ...patch });
	Object.assign(settings, patch);
	if (patch.theme) {
		document.documentElement.setAttribute('data-theme', settings.theme);
	}
	if (patch.itemSpacing !== undefined) {
		applyItemSpacing();
	}
}

/** Call after login so the correct user's settings are loaded and applied. */
export function reloadSettings() {
	Object.assign(settings, loadSettings());
	applyTheme();
	applyItemSpacing();
}

export function applyTheme() {
	document.documentElement.setAttribute('data-theme', settings.theme);
}

export function applyItemSpacing() {
	const s = settings.itemSpacing;
	const root = document.documentElement;
	root.style.setProperty('--item-spacing', `${s}px`);
	root.style.removeProperty('--row-min-height');
	if (s === 0) {
		root.style.setProperty('--row-icon-size', '1rem');
		root.style.setProperty('--row-line-height', '1');
	} else {
		root.style.removeProperty('--row-icon-size');
		root.style.removeProperty('--row-line-height');
	}
}
