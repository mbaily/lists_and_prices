export const billSections = {
	overdue: 'Overdue', due_today: 'Due today', upcoming: 'Upcoming',
	covered_early: 'Covered early', future_estimates: 'Future estimates',
	unscheduled: 'Unscheduled', recent_payments: 'Recent payments',
	monthly_estimates: 'Monthly estimates', inactive_bills: 'Inactive bills'
} as const;
export type BillSection = keyof typeof billSections;

export function findBillSections(text: string, includeWrapped = true): BillSection[] {
	const found: BillSection[] = [];
	for (const token of findIncludeTokens(text)) {
		if (token.type !== 'bills' || (!includeWrapped && token.wrap)) continue;
		const section = token.section as BillSection;
		if (Object.hasOwn(billSections, section) && !found.includes(section)) found.push(section);
	}
	return found;
}

export function billSectionRows(
	data: Record<string, unknown> | null,
	section: BillSection,
	displayedSections: readonly BillSection[] = []
): unknown[] | null {
	const rows = data?.[section];
	if (!Array.isArray(rows)) return null;
	const includeDueToday = section === 'upcoming' && !displayedSections.includes('due_today');
	const includeOverdue = (section === 'due_today' || includeDueToday) && !displayedSections.includes('overdue');
	const overdueRows = includeOverdue && Array.isArray(data?.overdue) ? data.overdue : [];
	const dueTodayRows = includeDueToday && Array.isArray(data?.due_today) ? data.due_today : [];
	return [...overdueRows, ...dueTodayRows, ...rows];
}

export function billLine(row: Record<string, unknown>, section: BillSection): string {
	const name = String(row.name ?? row.bill_name ?? row.currency ?? 'Bill');
	const amount = section === 'recent_payments' ? row.amount_paid : section === 'monthly_estimates' ? row.amount : row.effective_amount;
	const date = section === 'recent_payments' ? row.paid_date : row.next_due_date;
	const parts = [name];
	if (typeof amount === 'number' && Number.isFinite(amount)) parts.push(`${row.is_estimated ? '≈' : ''}${String(row.currency_symbol ?? row.currency ?? '')}${amount.toFixed(2)}`);
	if (typeof date === 'string' && date) parts.push(`${section === 'recent_payments' ? 'Paid' : 'due'} ${date}`);
	return parts.join(', ');
}
import { findIncludeTokens } from './includeTokens';
