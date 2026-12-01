export function reportTodoCheckbox(done: boolean): { symbol: string; label: string } {
	return done
		? { symbol: '☑', label: 'Completed todo' }
		: { symbol: '☐', label: 'Uncompleted todo' };
}
