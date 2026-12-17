import { ApiError, apiFetch } from './api';

const token = 'eyJ.session-token.secret';
const getToken = () => Promise.resolve(token);
const fetchMock = vi.fn<typeof fetch>();

function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('apiFetch', () => {
  it('AC-1: calls the API URL with the session token and parses JSON', async () => {
    respond(200, { userId: 'user_1' });

    await expect(apiFetch('/me', getToken)).resolves.toEqual({
      userId: 'user_1',
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://localhost:4000/me');
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      `Bearer ${token}`,
    );
  });

  it.each([403, 404, 500])(
    'AC-1: a %i response throws ApiError with the status',
    async (status) => {
      respond(status, { message: 'nope' });
      const onUnauthorized = vi.fn();

      const error = await apiFetch('/me', getToken, { onUnauthorized }).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(status);
      expect(onUnauthorized).not.toHaveBeenCalled();
    },
  );

  it('AC-1: a 401 with a token present throws ApiError and does not send the user to sign-in (no redirect loop)', async () => {
    // The user has a Clerk session, so /sign-in would bounce straight back.
    respond(401, { message: 'Unauthorized' });
    const onUnauthorized = vi.fn();

    const error = await apiFetch('/me', getToken, { onUnauthorized }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('AC-1: without a token it sends the user to sign-in and never calls the API', async () => {
    const onUnauthorized = vi.fn();

    await expect(
      apiFetch('/me', () => Promise.resolve(null), { onUnauthorized }),
    ).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('AC-1: a network failure is surfaced, not swallowed', async () => {
    const failure = new TypeError('Failed to fetch');
    fetchMock.mockRejectedValue(failure);

    await expect(apiFetch('/me', getToken)).rejects.toBe(failure);
  });

  it('AC-1: never logs or reports the token or the response body', async () => {
    const body = { secret: 'response-body-secret' };
    respond(500, body);
    const consoleSpies = (
      ['log', 'info', 'warn', 'error', 'debug'] as const
    ).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));

    const error = (await apiFetch('/me', getToken).catch(
      (caught: unknown) => caught,
    )) as ApiError;

    expect(error.message).not.toContain(token);
    expect(error.message).not.toContain(body.secret);
    expect(JSON.stringify(error)).not.toContain(body.secret);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
});
