import express from 'express';
import { SessionStore, isValidUsername } from './auth.ts';
import { requireAuth } from './auth-http.ts';

export interface SimpleTodoScopeConfig {
	username: string;
	apiKey: string;
}

export interface SimpleTodoProxyConfig {
	baseUrl?: string;
	bills?: SimpleTodoScopeConfig;
	calendar?: SimpleTodoScopeConfig;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_TIMEOUT_MS = 15_000;

function parseBaseUrl(raw: string | undefined, warn: (message: string) => void): string | undefined {
	const trimmed = raw?.trim();
	if (!trimmed) return undefined;
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		warn('Simple Todo proxy: SIMPLE_TODO_SERVER_URL must be a valid http:// or https:// URL; proxy disabled.');
		return undefined;
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		warn('Simple Todo proxy: SIMPLE_TODO_SERVER_URL must use http:// or https://; proxy disabled.');
		return undefined;
	}
	if (parsed.username || parsed.password || parsed.search || parsed.hash) {
		warn('Simple Todo proxy: SIMPLE_TODO_SERVER_URL must not contain credentials, query parameters, or fragments; proxy disabled.');
		return undefined;
	}
	const pathname = parsed.pathname.replace(/\/+$/, '');
	return `${parsed.origin}${pathname}`;
}

function parseApiKey(raw: string | undefined, envName: string, warn: (message: string) => void): string | undefined {
	const trimmed = raw?.trim();
	if (!trimmed) return undefined;
	if (/[\s\r\n\x00-\x1f\x7f]/.test(trimmed)) {
		warn(`Simple Todo proxy: ${envName} contains invalid whitespace or control characters; scope disabled.`);
		return undefined;
	}
	return trimmed;
}

function parseAllowedUser(
	specificRaw: string | undefined,
	sharedRaw: string | undefined,
	scopeName: string,
	specificEnvName: string,
	warn: (message: string) => void
): string | undefined {
	const candidate = specificRaw?.trim() || sharedRaw?.trim();
	if (!candidate) {
		warn(`Simple Todo proxy: ${scopeName} API key is set, but SIMPLE_TODO_USER (or ${specificEnvName}) is not set; ${scopeName} proxy disabled.`);
		return undefined;
	}
	if (!isValidUsername(candidate)) {
		warn(`Simple Todo proxy: invalid username in SIMPLE_TODO_USER/${specificEnvName}; ${scopeName} proxy disabled.`);
		return undefined;
	}
	return candidate;
}

/**
 * Read server-side Simple Todo Bearer proxy configuration from environment variables.
 * Fails closed: each scope requires a valid base URL, API key, and allowed Lists & Prices username.
 */
export function readSimpleTodoProxyConfig(
	env: NodeJS.ProcessEnv = process.env,
	warn: (message: string) => void = (message) => console.warn(message)
): SimpleTodoProxyConfig {
	const billsKey = parseApiKey(env.SIMPLE_TODO_BILLS_API_KEY, 'SIMPLE_TODO_BILLS_API_KEY', warn);
	const calendarKey = parseApiKey(env.SIMPLE_TODO_CALENDAR_API_KEY, 'SIMPLE_TODO_CALENDAR_API_KEY', warn);
	const hasAnyKey = Boolean(billsKey || calendarKey);
	const baseUrl = parseBaseUrl(env.SIMPLE_TODO_SERVER_URL, warn);

	if (hasAnyKey && !baseUrl) {
		if (!env.SIMPLE_TODO_SERVER_URL?.trim()) {
			warn('Simple Todo proxy: API key is set, but SIMPLE_TODO_SERVER_URL is not set; proxy disabled.');
		}
		return {};
	}
	if (!baseUrl) return {};

	const config: SimpleTodoProxyConfig = { baseUrl };
	if (billsKey) {
		const username = parseAllowedUser(
			env.SIMPLE_TODO_BILLS_USER,
			env.SIMPLE_TODO_USER,
			'bills',
			'SIMPLE_TODO_BILLS_USER',
			warn
		);
		if (username) config.bills = { username, apiKey: billsKey };
	}
	if (calendarKey) {
		const username = parseAllowedUser(
			env.SIMPLE_TODO_CALENDAR_USER,
			env.SIMPLE_TODO_USER,
			'calendar',
			'SIMPLE_TODO_CALENDAR_USER',
			warn
		);
		if (username) config.calendar = { username, apiKey: calendarKey };
	}
	return config;
}

export function createSimpleTodoRouter(
	sessions: SessionStore,
	config: SimpleTodoProxyConfig,
	options?: { fetcher?: typeof fetch; timeoutMs?: number }
) {
	const router = express.Router();
	const fetcher = options?.fetcher ?? fetch;
	const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

	router.use((_req, res, next) => {
		res.set('Cache-Control', 'no-store');
		next();
	});
	router.use(requireAuth(sessions));

	async function forwardJson(
		res: express.Response,
		scope: SimpleTodoScopeConfig | undefined,
		upstreamUrl: string,
		scopeLabel: string
	) {
		const sessionUser = res.locals.session?.username as string | undefined;
		if (!config.baseUrl || !scope || sessionUser !== scope.username) {
			return res.status(501).json({
				configured: false,
				error: `Simple Todo ${scopeLabel} proxy is not configured.`
			});
		}

		let upstream: Response;
		try {
			upstream = await fetcher(upstreamUrl, {
				method: 'GET',
				headers: {
					Authorization: `Bearer ${scope.apiKey}`,
					Accept: 'application/json'
				},
				redirect: 'error',
				signal: AbortSignal.timeout(timeoutMs)
			});
		} catch {
			return res.status(503).json({ error: `Simple Todo ${scopeLabel} service is unavailable.` });
		}

		if (upstream.status === 401 || upstream.status === 403) {
			return res.status(502).json({ error: `Simple Todo ${scopeLabel} API key was rejected.` });
		}
		if (upstream.status === 422) {
			return res.status(422).json({ error: `Invalid Simple Todo ${scopeLabel} request.` });
		}
		if (!upstream.ok) {
			return res.status(503).json({ error: `Simple Todo ${scopeLabel} service is unavailable.` });
		}

		let text: string;
		try {
			text = await upstream.text();
			JSON.parse(text);
		} catch {
			return res.status(502).json({ error: `Invalid Simple Todo ${scopeLabel} response.` });
		}

		res.status(200).type('application/json').send(text);
	}

	router.get('/bills', async (req, res) => {
		const showInactive = req.query.show_inactive;
		if (showInactive !== undefined && showInactive !== '0' && showInactive !== '1') {
			return res.status(422).json({ error: 'Invalid show_inactive parameter.' });
		}
		const query = showInactive === '1' ? '?show_inactive=1' : '';
		await forwardJson(res, config.bills, `${config.baseUrl ?? ''}/api/bills${query}`, 'bills');
	});

	router.get('/calendar/events', async (req, res) => {
		const startDate = req.query.start_date;
		const endDate = req.query.end_date;
		if (
			typeof startDate !== 'string' ||
			typeof endDate !== 'string' ||
			!DATE_PATTERN.test(startDate) ||
			!DATE_PATTERN.test(endDate)
		) {
			return res.status(422).json({ error: 'Invalid calendar date range.' });
		}
		const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
		await forwardJson(
			res,
			config.calendar,
			`${config.baseUrl ?? ''}/api/calendar/events?${params.toString()}`,
			'calendar'
		);
	});

	router.use((_req, res) => {
		res.status(404).json({ error: 'Not found' });
	});

	return router;
}
