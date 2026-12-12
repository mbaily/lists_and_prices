export function getSimpleTodoSetting(): string {
	if (typeof __SIMPLE_TODO_URL__ !== 'undefined') {
		return __SIMPLE_TODO_URL__;
	}
	if (typeof process !== 'undefined' && process.env) {
		return process.env.SIMPLE_TODO_URL ?? process.env.PUBLIC_SIMPLE_TODO_URL ?? '';
	}
	return '';
}

export function resolveSimpleTodoBaseUrl(configuredUrl = getSimpleTodoSetting(), appBase = ''): string {
	const raw = (configuredUrl || '').trim();
	if (!raw) {
		return `${appBase || ''}/../simple_todo`;
	}
	return raw.replace(/\/+$/, '');
}

export function simpleTodoPageUrl(
	page: 'bills' | 'calendar',
	appBase = '',
	configuredUrl = getSimpleTodoSetting()
): string {
	const baseUrl = resolveSimpleTodoBaseUrl(configuredUrl, appBase);
	const cleanPage = page.replace(/^\/+/, '');
	return `${baseUrl}/${cleanPage}`;
}

export function simpleTodoApiUrl(
	path: string,
	appBase = '',
	options?: { configuredUrl?: string; appBase?: string; origin?: string }
): URL {
	const configured = options?.configuredUrl ?? getSimpleTodoSetting();
	const base = options?.appBase ?? appBase;
	const cleanPath = path.replace(/^\/+/, '');
	const trimmed = (configured || '').trim().replace(/\/+$/, '');
	const origin = options?.origin ?? (typeof location !== 'undefined' ? location.origin : 'http://localhost');

	if (!trimmed) {
		const baseHref = `${origin}${base || ''}/`;
		return new URL(`../simple_todo/${cleanPath}`, baseHref);
	}
	if (/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed)) {
		return new URL(`${trimmed}/${cleanPath}`);
	}
	if (trimmed.startsWith('/')) {
		return new URL(`${trimmed}/${cleanPath}`, origin);
	}
	const baseHref = `${origin}${base || ''}/`;
	return new URL(`${trimmed}/${cleanPath}`, baseHref);
}

export function simpleTodoProxyUrl(path: string, appBase = ''): string {
	const cleanBase = appBase.replace(/\/+$/, '');
	const cleanPath = path.replace(/^\/+/, '');
	return `${cleanBase}/api/simple-todo/${cleanPath}`;
}

export async function fetchSimpleTodoApi(
	proxyPath: string,
	directApiPath: string,
	options: {
		base?: string;
		signal?: AbortSignal;
		authErrorMessage: string;
		sessionErrorMessage?: string;
		unavailableMessage: string;
		fetcher?: typeof fetch;
		origin?: string;
		configuredUrl?: string;
	}
): Promise<string> {
	const fetcher = options.fetcher ?? fetch;
	const appBase = options.base ?? '';
	const proxyResponse = await fetcher(simpleTodoProxyUrl(proxyPath, appBase), {
		credentials: 'same-origin',
		cache: 'no-store',
		signal: options.signal
	});
	if (proxyResponse.ok) {
		return await proxyResponse.text();
	}
	if (proxyResponse.status === 401) {
		throw new Error(options.sessionErrorMessage ?? options.authErrorMessage);
	}
	if (proxyResponse.status !== 501 && proxyResponse.status !== 404) {
		throw new Error(options.unavailableMessage);
	}

	const url = simpleTodoApiUrl(directApiPath, appBase, {
		configuredUrl: options.configuredUrl,
		origin: options.origin
	});
	const currentOrigin = options.origin ?? (typeof location !== 'undefined' ? location.origin : undefined);
	const credentials = currentOrigin && url.origin !== currentOrigin ? 'include' : 'same-origin';
	const directResponse = await fetcher(url, {
		credentials,
		cache: 'no-store',
		signal: options.signal
	});
	if (directResponse.status === 401 || directResponse.status === 403) {
		throw new Error(options.authErrorMessage);
	}
	if (!directResponse.ok) {
		throw new Error(options.unavailableMessage);
	}
	return await directResponse.text();
}

