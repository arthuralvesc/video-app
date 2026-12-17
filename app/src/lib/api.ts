import { settings } from './settings';

/** A non-2xx answer from the API. Carries only the status: never the body. */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API request failed with status ${status}`);
    this.name = 'ApiError';
  }
}

export type GetToken = () => Promise<string | null>;

export type ApiFetchOptions = {
  init?: RequestInit;
  /**
   * Called only when there is no token; by default opens the sign-in page.
   * A 401 with a token just throws: the user has a session, so /sign-in would
   * bounce back here and loop.
   */
  onUnauthorized?: () => void;
};

function goToSignIn() {
  window.location.assign('/sign-in');
}

/**
 * Calls the API with the user's Clerk session token and parses the JSON answer.
 * The browser talks to the API directly (ADR 0000); the API decides (ADR 0008).
 */
export async function apiFetch<T>(
  path: string,
  getToken: GetToken,
  { init, onUnauthorized = goToSignIn }: ApiFetchOptions = {},
): Promise<T> {
  const token = await getToken();
  if (!token) {
    onUnauthorized();
    throw new ApiError(401);
  }
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${settings.apiUrl}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) throw new ApiError(response.status);
  return (await response.json()) as T;
}
