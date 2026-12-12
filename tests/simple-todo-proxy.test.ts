import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { once } from 'node:events';
import http from 'node:http';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import express from 'express';
import { COOKIE_NAME, SessionStore } from '../server/auth.ts';
import {
	createSimpleTodoRouter,
	readSimpleTodoProxyConfig,
	type SimpleTodoProxyConfig
} from '../server/simple-todo-proxy.ts';

const SECRET = 'isolated-simple-todo-proxy-test-secret';
const PASSWORD = 'test-password';
const HASH = bcrypt.hashSync(PASSWORD, 4);

async function startProxyServer(
	t: TestContext,
	config: SimpleTodoProxyConfig,
	routerOptions?: { fetcher?: typeof fetch; timeoutMs?: number }
) {
	const db = new Database(':memory:');
	t.after(() => db.close());
	const users = new Map([['alice', HASH], ['bob', HASH]]);
	const sessions = new SessionStore(db, {
		secret: SECRET,
		readPasswordHash: (name) => users.get(name),
		ttlMs: 60_000
	});

	const app = express();
	app.use('/api/simple-todo', createSimpleTodoRouter(sessions, config, routerOptions));
	const server = http.createServer(app);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
	const port = (server.address() as { port: number }).port;

	const aliceSession = await sessions.login('alice', PASSWORD);
	const bobSession = await sessions.login('bob', PASSWORD);
	assert.ok(aliceSession && bobSession);

	return {
		baseUrl: `http://127.0.0.1:${port}`,
		aliceCookie: `${COOKIE_NAME}=${encodeURIComponent(aliceSession.token)}`,
		bobCookie: `${COOKIE_NAME}=${encodeURIComponent(bobSession.token)}`
	};
}

test('readSimpleTodoProxyConfig parses valid config and strips trailing slashes', () => {
	const warnings: string[] = [];
	const config = readSimpleTodoProxyConfig(
		{
			SIMPLE_TODO_SERVER_URL: 'https://example.test/simple_todo///',
			SIMPLE_TODO_USER: 'alice',
			SIMPLE_TODO_BILLS_API_KEY: 'bills-key-123',
			SIMPLE_TODO_CALENDAR_API_KEY: 'cal-key-456'
		},
		(msg) => warnings.push(msg)
	);
	assert.deepEqual(warnings, []);
	assert.deepEqual(config, {
		baseUrl: 'https://example.test/simple_todo',
		bills: { username: 'alice', apiKey: 'bills-key-123' },
		calendar: { username: 'alice', apiKey: 'cal-key-456' }
	});
});

test('readSimpleTodoProxyConfig supports per-scope users and stays silent when unset', () => {
	const emptyWarnings: string[] = [];
	assert.deepEqual(readSimpleTodoProxyConfig({}, (msg) => emptyWarnings.push(msg)), {});
	assert.deepEqual(emptyWarnings, []);

	const warnings: string[] = [];
	const config = readSimpleTodoProxyConfig(
		{
			SIMPLE_TODO_SERVER_URL: 'http://127.0.0.1:8000',
			SIMPLE_TODO_BILLS_USER: 'alice',
			SIMPLE_TODO_BILLS_API_KEY: 'bills-key',
			SIMPLE_TODO_CALENDAR_USER: 'bob',
			SIMPLE_TODO_CALENDAR_API_KEY: 'cal-key'
		},
		(msg) => warnings.push(msg)
	);
	assert.deepEqual(warnings, []);
	assert.deepEqual(config, {
		baseUrl: 'http://127.0.0.1:8000',
		bills: { username: 'alice', apiKey: 'bills-key' },
		calendar: { username: 'bob', apiKey: 'cal-key' }
	});
});

test('readSimpleTodoProxyConfig fails closed on missing or invalid settings without leaking keys', () => {
	const secretKey = 'super-secret-bearer-token-value';
	const cases: Array<[NodeJS.ProcessEnv, RegExp]> = [
		[{ SIMPLE_TODO_BILLS_API_KEY: secretKey, SIMPLE_TODO_USER: 'alice' }, /SIMPLE_TODO_SERVER_URL/],
		[{ SIMPLE_TODO_SERVER_URL: 'http://127.0.0.1:8000', SIMPLE_TODO_BILLS_API_KEY: secretKey }, /SIMPLE_TODO_USER/],
		[{ SIMPLE_TODO_SERVER_URL: 'ftp://127.0.0.1:8000', SIMPLE_TODO_USER: 'alice', SIMPLE_TODO_BILLS_API_KEY: secretKey }, /http:\/\/ or https:\/\//],
		[{ SIMPLE_TODO_SERVER_URL: 'http://user:pass@127.0.0.1:8000', SIMPLE_TODO_USER: 'alice', SIMPLE_TODO_BILLS_API_KEY: secretKey }, /credentials/],
		[{ SIMPLE_TODO_SERVER_URL: 'http://127.0.0.1:8000?a=1', SIMPLE_TODO_USER: 'alice', SIMPLE_TODO_BILLS_API_KEY: secretKey }, /query/],
		[{ SIMPLE_TODO_SERVER_URL: 'http://127.0.0.1:8000', SIMPLE_TODO_USER: 'alice', SIMPLE_TODO_BILLS_API_KEY: 'bad key\nheader' }, /whitespace/],
		[{ SIMPLE_TODO_SERVER_URL: 'http://127.0.0.1:8000', SIMPLE_TODO_USER: 'bad/user', SIMPLE_TODO_CALENDAR_API_KEY: secretKey }, /invalid username/]
	];
	for (const [env, expectedWarning] of cases) {
		const warnings: string[] = [];
		const config = readSimpleTodoProxyConfig(env, (msg) => warnings.push(msg));
		assert.equal(config.bills, undefined);
		assert.equal(config.calendar, undefined);
		assert.ok(warnings.some((w) => expectedWarning.test(w)), `Expected warning matching ${expectedWarning}, got ${JSON.stringify(warnings)}`);
		assert.ok(warnings.every((w) => !w.includes(secretKey)), 'Warning must never include API key');
	}
});

test('proxy forwards bills and calendar requests with scoped Bearer keys and enforces user isolation', async (t) => {
	const received: Array<{ url: string; auth: string | undefined }> = [];
	const upstreamApp = express();
	upstreamApp.get('/sub/api/bills', (req, res) => {
		received.push({ url: req.originalUrl, auth: req.headers.authorization });
		res.setHeader('Set-Cookie', 'upstream=ignored; Path=/');
		res.json({ overdue: [], due_today: [], upcoming: [{ name: 'Power' }] });
	});
	upstreamApp.get('/sub/api/calendar/events', (req, res) => {
		received.push({ url: req.originalUrl, auth: req.headers.authorization });
		res.json({ occurrences: [{ event: { id: 1, title: 'Dentist', all_day: false }, occurrence_at: '2026-12-13T10:00:00', completed: false }] });
	});
	const upstreamServer = http.createServer(upstreamApp);
	upstreamServer.listen(0, '127.0.0.1');
	await once(upstreamServer, 'listening');
	t.after(() => new Promise<void>((resolve) => upstreamServer.close(() => resolve())));
	const upstreamPort = (upstreamServer.address() as { port: number }).port;

	const { baseUrl, aliceCookie, bobCookie } = await startProxyServer(t, {
		baseUrl: `http://127.0.0.1:${upstreamPort}/sub`,
		bills: { username: 'alice', apiKey: 'bills-secret' },
		calendar: { username: 'alice', apiKey: 'calendar-secret' }
	});

	// Unauthenticated Lists & Prices request -> 401 JSON without WWW-Authenticate
	const unauthRes = await fetch(`${baseUrl}/api/simple-todo/bills?show_inactive=1`);
	assert.equal(unauthRes.status, 401);
	assert.equal(unauthRes.headers.get('www-authenticate'), null);
	assert.equal(unauthRes.headers.get('cache-control'), 'no-store');
	assert.equal(received.length, 0);

	// Different authenticated Lists & Prices user (bob) -> 501, upstream never touched
	const bobBills = await fetch(`${baseUrl}/api/simple-todo/bills?show_inactive=1`, { headers: { Cookie: bobCookie } });
	assert.equal(bobBills.status, 501);
	assert.deepEqual(await bobBills.json(), { configured: false, error: 'Simple Todo bills proxy is not configured.' });
	assert.equal(received.length, 0);

	// Allowed user (alice) -> bills proxied with Bearer token
	const billsRes = await fetch(`${baseUrl}/api/simple-todo/bills?show_inactive=1`, { headers: { Cookie: aliceCookie } });
	assert.equal(billsRes.status, 200);
	assert.equal(billsRes.headers.get('cache-control'), 'no-store');
	assert.equal(billsRes.headers.get('set-cookie'), null);
	assert.deepEqual(await billsRes.json(), { overdue: [], due_today: [], upcoming: [{ name: 'Power' }] });
	assert.deepEqual(received[0], { url: '/sub/api/bills?show_inactive=1', auth: 'Bearer bills-secret' });

	// Allowed user (alice) -> calendar proxied with distinct Bearer token
	const calRes = await fetch(
		`${baseUrl}/api/simple-todo/calendar/events?start_date=2026-12-01&end_date=2026-12-31`,
		{ headers: { Cookie: aliceCookie } }
	);
	assert.equal(calRes.status, 200);
	assert.equal(calRes.headers.get('cache-control'), 'no-store');
	const calJson = (await calRes.json()) as { occurrences: Array<{ event: { title: string } }> };
	assert.equal(calJson.occurrences[0].event.title, 'Dentist');
	assert.deepEqual(received[1], {
		url: '/sub/api/calendar/events?start_date=2026-12-01&end_date=2026-12-31',
		auth: 'Bearer calendar-secret'
	});

	// Invalid query parameters rejected with 422 before hitting upstream
	const badBills = await fetch(`${baseUrl}/api/simple-todo/bills?show_inactive=yes`, { headers: { Cookie: aliceCookie } });
	assert.equal(badBills.status, 422);
	const badCal = await fetch(`${baseUrl}/api/simple-todo/calendar/events?start_date=bad&end_date=2026-12-31`, { headers: { Cookie: aliceCookie } });
	assert.equal(badCal.status, 422);
	assert.equal(received.length, 2);

	// Unknown route -> 404 JSON
	const unknown = await fetch(`${baseUrl}/api/simple-todo/unknown`, { headers: { Cookie: aliceCookie } });
	assert.equal(unknown.status, 404);
});

test('proxy maps upstream auth, redirect, non-JSON and 5xx failures safely without leaking WWW-Authenticate', async (t) => {
	let mode: '401' | '422' | '500' | 'html' | 'redirect' = '401';
	let redirectedHit = false;
	const upstreamApp = express();
	upstreamApp.get('/redirected', (_req, res) => {
		redirectedHit = true;
		res.json({ leaked: true });
	});
	upstreamApp.get('/api/bills', (_req, res) => {
		if (mode === '401') {
			res.setHeader('WWW-Authenticate', 'Basic realm="simple_todo"');
			return res.status(401).json({ error: 'Unauthorized' });
		}
		if (mode === '422') return res.status(422).json({ error: 'Unprocessable' });
		if (mode === '500') return res.status(500).json({ error: 'Boom' });
		if (mode === 'html') return res.status(200).type('text/html').send('<html>Login</html>');
		return res.redirect(302, '/redirected');
	});
	const upstreamServer = http.createServer(upstreamApp);
	upstreamServer.listen(0, '127.0.0.1');
	await once(upstreamServer, 'listening');
	t.after(() => new Promise<void>((resolve) => upstreamServer.close(() => resolve())));
	const upstreamPort = (upstreamServer.address() as { port: number }).port;

	const { baseUrl, aliceCookie } = await startProxyServer(t, {
		baseUrl: `http://127.0.0.1:${upstreamPort}`,
		bills: { username: 'alice', apiKey: 'bills-secret' }
	});

	// Upstream 401 -> 502 with NO WWW-Authenticate header
	mode = '401';
	const rejected = await fetch(`${baseUrl}/api/simple-todo/bills`, { headers: { Cookie: aliceCookie } });
	assert.equal(rejected.status, 502);
	assert.equal(rejected.headers.get('www-authenticate'), null);

	// Upstream 422 -> 422
	mode = '422';
	const unprocessable = await fetch(`${baseUrl}/api/simple-todo/bills`, { headers: { Cookie: aliceCookie } });
	assert.equal(unprocessable.status, 422);

	// Upstream 500 -> 503
	mode = '500';
	const serverErr = await fetch(`${baseUrl}/api/simple-todo/bills`, { headers: { Cookie: aliceCookie } });
	assert.equal(serverErr.status, 503);

	// Upstream 200 HTML -> 502
	mode = 'html';
	const htmlErr = await fetch(`${baseUrl}/api/simple-todo/bills`, { headers: { Cookie: aliceCookie } });
	assert.equal(htmlErr.status, 502);

	// Upstream 302 redirect -> never followed (Bearer key not leaked), returns 503
	mode = 'redirect';
	const redirectErr = await fetch(`${baseUrl}/api/simple-todo/bills`, { headers: { Cookie: aliceCookie } });
	assert.equal(redirectErr.status, 503);
	assert.equal(redirectedHit, false);

	// Unconfigured scope (calendar) -> 501
	const unconfiguredCal = await fetch(
		`${baseUrl}/api/simple-todo/calendar/events?start_date=2026-12-01&end_date=2026-12-07`,
		{ headers: { Cookie: aliceCookie } }
	);
	assert.equal(unconfiguredCal.status, 501);
});
