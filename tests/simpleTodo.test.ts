import { test } from 'node:test';
import { deepStrictEqual, rejects, strictEqual } from 'node:assert';
import {
	getSimpleTodoSetting,
	resolveSimpleTodoBaseUrl,
	simpleTodoPageUrl,
	simpleTodoApiUrl,
	simpleTodoProxyUrl,
	fetchSimpleTodoApi
} from '../src/lib/simpleTodo.ts';

test('defaults to sibling relative reference when no environment variable is set', () => {
	strictEqual(resolveSimpleTodoBaseUrl('', ''), '/../simple_todo');
	strictEqual(resolveSimpleTodoBaseUrl('', '/lists'), '/lists/../simple_todo');

	strictEqual(simpleTodoPageUrl('bills', '', ''), '/../simple_todo/bills');
	strictEqual(simpleTodoPageUrl('bills', '/lists', ''), '/lists/../simple_todo/bills');
	strictEqual(simpleTodoPageUrl('calendar', '', ''), '/../simple_todo/calendar');
	strictEqual(simpleTodoPageUrl('calendar', '/lists', ''), '/lists/../simple_todo/calendar');

	const billsApi = simpleTodoApiUrl('api/bills?show_inactive=1', '', {
		configuredUrl: '',
		origin: 'http://localhost:8080'
	});
	strictEqual(billsApi.href, 'http://localhost:8080/simple_todo/api/bills?show_inactive=1');

	const calendarApi = simpleTodoApiUrl('api/calendar/events', '/lists', {
		configuredUrl: '',
		origin: 'https://example.com'
	});
	strictEqual(calendarApi.href, 'https://example.com/simple_todo/api/calendar/events');
});

test('resolves absolute URLs for pages and APIs', () => {
	const absolute = 'https://todo.example.com';
	strictEqual(resolveSimpleTodoBaseUrl(absolute), 'https://todo.example.com');
	strictEqual(resolveSimpleTodoBaseUrl(`${absolute}/`), 'https://todo.example.com');

	strictEqual(simpleTodoPageUrl('bills', '', absolute), 'https://todo.example.com/bills');
	strictEqual(simpleTodoPageUrl('calendar', '', `${absolute}/`), 'https://todo.example.com/calendar');

	const billsApi = simpleTodoApiUrl('api/bills?show_inactive=1', '', {
		configuredUrl: absolute,
		origin: 'https://lists.example.com'
	});
	strictEqual(billsApi.href, 'https://todo.example.com/api/bills?show_inactive=1');

	const calendarApi = simpleTodoApiUrl('api/calendar/events', '', {
		configuredUrl: `${absolute}/sub/`,
		origin: 'https://lists.example.com'
	});
	strictEqual(calendarApi.href, 'https://todo.example.com/sub/api/calendar/events');
});

test('resolves custom root-relative paths', () => {
	const customPath = '/custom_todo';
	strictEqual(simpleTodoPageUrl('bills', '/lists', customPath), '/custom_todo/bills');
	strictEqual(simpleTodoPageUrl('calendar', '/lists', `${customPath}/`), '/custom_todo/calendar');

	const api = simpleTodoApiUrl('api/bills?show_inactive=1', '/lists', {
		configuredUrl: customPath,
		origin: 'https://example.com'
	});
	strictEqual(api.href, 'https://example.com/custom_todo/api/bills?show_inactive=1');
});

test('resolves custom relative paths', () => {
	const relPath = '../other_todo';
	strictEqual(simpleTodoPageUrl('bills', '', relPath), '../other_todo/bills');

	const api = simpleTodoApiUrl('api/calendar/events', '', {
		configuredUrl: relPath,
		origin: 'http://localhost:3000'
	});
	strictEqual(api.href, 'http://localhost:3000/other_todo/api/calendar/events');
});

test('reads from SIMPLE_TODO_URL and PUBLIC_SIMPLE_TODO_URL environment variables', () => {
	const origSimple = process.env.SIMPLE_TODO_URL;
	const origPublic = process.env.PUBLIC_SIMPLE_TODO_URL;

	try {
		delete process.env.SIMPLE_TODO_URL;
		delete process.env.PUBLIC_SIMPLE_TODO_URL;
		strictEqual(getSimpleTodoSetting(), '');

		process.env.PUBLIC_SIMPLE_TODO_URL = 'https://public-todo.example.com';
		strictEqual(getSimpleTodoSetting(), 'https://public-todo.example.com');

		process.env.SIMPLE_TODO_URL = 'https://todo.example.com';
		strictEqual(getSimpleTodoSetting(), 'https://todo.example.com');
	} finally {
		if (origSimple !== undefined) process.env.SIMPLE_TODO_URL = origSimple;
		else delete process.env.SIMPLE_TODO_URL;
		if (origPublic !== undefined) process.env.PUBLIC_SIMPLE_TODO_URL = origPublic;
		else delete process.env.PUBLIC_SIMPLE_TODO_URL;
	}
});

test('simpleTodoProxyUrl builds app-relative proxy URLs', () => {
	strictEqual(simpleTodoProxyUrl('bills?show_inactive=1', ''), '/api/simple-todo/bills?show_inactive=1');
	strictEqual(simpleTodoProxyUrl('/bills?show_inactive=1', '/lists_and_prices'), '/lists_and_prices/api/simple-todo/bills?show_inactive=1');
	strictEqual(simpleTodoProxyUrl('calendar/events?start_date=2026-12-01&end_date=2026-12-07', '/lists/'), '/lists/api/simple-todo/calendar/events?start_date=2026-12-01&end_date=2026-12-07');
});

test('fetchSimpleTodoApi uses same-origin server proxy first without touching direct Simple Todo URL', async () => {
	const calls: Array<{ url: string; credentials: RequestCredentials | undefined }> = [];
	const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(input), credentials: init?.credentials });
		return new Response('{"upcoming":[]}', { status: 200 });
	}) as typeof fetch;

	const text = await fetchSimpleTodoApi('bills?show_inactive=1', 'api/bills?show_inactive=1', {
		base: '/lists_and_prices',
		authErrorMessage: 'Sign in to Simple Todo to view bills.',
		sessionErrorMessage: 'Sign in again to view bills.',
		unavailableMessage: 'Bills service is unavailable.',
		fetcher,
		origin: 'https://example.com'
	});
	strictEqual(text, '{"upcoming":[]}');
	deepStrictEqual(calls, [{ url: '/lists_and_prices/api/simple-todo/bills?show_inactive=1', credentials: 'same-origin' }]);
});

test('fetchSimpleTodoApi falls back to direct Simple Todo URL only on 501 or 404', async () => {
	for (const proxyStatus of [501, 404]) {
		const calls: Array<{ url: string; credentials: RequestCredentials | undefined }> = [];
		const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			calls.push({ url, credentials: init?.credentials });
			if (url.includes('/api/simple-todo/')) return new Response('{}', { status: proxyStatus });
			return new Response('{"occurrences":[]}', { status: 200 });
		}) as typeof fetch;

		const text = await fetchSimpleTodoApi(
			'calendar/events?start_date=2026-12-01&end_date=2026-12-07',
			'api/calendar/events?start_date=2026-12-01&end_date=2026-12-07',
			{
				base: '/lists_and_prices',
				authErrorMessage: 'Sign in to Simple Todo to view calendar events.',
				unavailableMessage: 'Calendar service is unavailable.',
				fetcher,
				origin: 'https://example.com',
				configuredUrl: ''
			}
		);
		strictEqual(text, '{"occurrences":[]}');
		deepStrictEqual(calls, [
			{ url: '/lists_and_prices/api/simple-todo/calendar/events?start_date=2026-12-01&end_date=2026-12-07', credentials: 'same-origin' },
			{ url: 'https://example.com/simple_todo/api/calendar/events?start_date=2026-12-01&end_date=2026-12-07', credentials: 'same-origin' }
		]);
	}
});

test('fetchSimpleTodoApi does not fall back to direct URL on 401, 502, 503 or network error', async () => {
	for (const [status, expectedError] of [
		[401, /Sign in again to view bills\./],
		[502, /Bills service is unavailable\./],
		[503, /Bills service is unavailable\./]
	] as const) {
		const calls: string[] = [];
		const fetcher = (async (input: string | URL | Request) => {
			calls.push(String(input));
			return new Response('{}', { status });
		}) as typeof fetch;

		await rejects(
			() => fetchSimpleTodoApi('bills?show_inactive=1', 'api/bills?show_inactive=1', {
				base: '/lists_and_prices',
				authErrorMessage: 'Sign in to Simple Todo to view bills.',
				sessionErrorMessage: 'Sign in again to view bills.',
				unavailableMessage: 'Bills service is unavailable.',
				fetcher,
				origin: 'https://example.com'
			}),
			expectedError
		);
		deepStrictEqual(calls, ['/lists_and_prices/api/simple-todo/bills?show_inactive=1']);
	}
});

