/** What the add bar creates: a todo, a note or a folder. */
export type AddMode = 'todo' | 'note' | 'folder';

/** Remembering the add bar mode is a view preference, so it stays out of undo. */
export const ADD_MODE_ORIGIN = Symbol('add-mode');

export function isAddMode(value: unknown): value is AddMode {
	return value === 'todo' || value === 'note' || value === 'folder';
}
