import { FakeXhr } from './fake-xhr';
import { PartError, putPart } from './put-part';

const url = 'https://storage.example/part?X-Amz-Signature=secret';
const blob = new Blob(['data']);
const onProgress = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  onProgress.mockReset();
  FakeXhr.install();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Starts a part and returns its request and how it settles. */
function put(signal?: AbortSignal) {
  const result = putPart(url, blob, { onProgress, signal }).catch(
    (error: unknown) => error,
  );
  return { xhr: FakeXhr.sent[0]!, result };
}

describe('putPart', () => {
  it('UP-8: PUTs the part and reports every progress event', async () => {
    const { xhr, result } = put();
    xhr.progress(1);
    xhr.progress(4);
    xhr.respond(200);

    await expect(result).resolves.toBeUndefined();
    expect(xhr).toMatchObject({ method: 'PUT', url, body: blob });
    expect(onProgress.mock.calls).toEqual([[1], [4]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('UP-5: fails after 60 s without progress, and only then', async () => {
    const { xhr, result } = put();
    vi.advanceTimersByTime(59_999);
    xhr.progress(1);
    vi.advanceTimersByTime(59_999);
    expect(xhr.aborted).toBe(false);
    vi.advanceTimersByTime(1);

    expect(xhr.aborted).toBe(true);
    await expect(result).resolves.toMatchObject({ status: 0 });
  });

  it('UP-5: the signal aborts the request, or stops it from starting', async () => {
    const controller = new AbortController();
    const { xhr, result } = put(controller.signal);
    controller.abort();

    expect(xhr.aborted).toBe(true);
    await expect(result).resolves.toBe(controller.signal.reason);
    await expect(put(controller.signal).result).resolves.toBe(
      controller.signal.reason,
    );
    expect(FakeXhr.sent).toHaveLength(1);
  });

  it.each([403, 0])(
    'US-6: a failure with status %i carries the status, never the signed URL',
    async (status) => {
      const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
        (level) => vi.spyOn(console, level).mockImplementation(() => {}),
      );
      const { xhr, result } = put();
      if (status) xhr.respond(status);
      else xhr.fail();

      const error = (await result) as PartError;
      expect(error).toBeInstanceOf(PartError);
      expect(error.status).toBe(status);
      expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain('secret');
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    },
  );
});
