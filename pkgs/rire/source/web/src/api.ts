export type Api = <T>(path: string, options?: RequestInit) => Promise<T>;

export function createApi(options: {
  token: () => string;
  authMode: () => 'token' | 'proxy';
  onUnauthorized: () => void;
}): Api {
  return async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers);
    headers.set('X-Rire-Request', '1');
    headers.set('Content-Type', 'application/json');
    if (options.authMode() === 'token' && options.token())
      headers.set('Authorization', `Bearer ${options.token()}`);
    const response = await fetch(path, { ...init, headers });
    if (response.status === 401) options.onUnauthorized();
    const data = await response.json();
    if (!response.ok)
      throw new Error(data.error || `Request failed (${response.status})`);
    return data as T;
  };
}
