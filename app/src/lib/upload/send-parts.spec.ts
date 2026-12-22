import { FakeXhr } from './fake-xhr';
import { sendParts } from './send-parts';

const file = new File(['aaaabbbbccccdd'], 'private-name.mp4');
const onProgress = vi.fn();

const part = (partNumber: number) => ({ partNumber, url: `/${partNumber}` });
const upload = {
  partSize: 4,
  maxPartsInFlight: 2,
  parts: [1, 2, 3, 4].map(part),
};

/** Starts sending; `error` is undefined once it succeeds. */
function send(changes: object = {}, signal?: AbortSignal) {
  return sendParts({
    file,
    upload: { ...upload, ...changes },
    onProgress,
    signal,
  }).catch((error: unknown) => error);
}

/** Lets pending promises run, then returns the URLs requested so far. */
async function requested(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
  return FakeXhr.sent.map((xhr) => xhr.url);
}

beforeEach(() => {
  vi.useFakeTimers();
  onProgress.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  FakeXhr.install();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sendParts', () => {
  it('UP-6: the parts, joined in order, equal the file, never more than 2 at once (UP-5)', async () => {
    const result = send();
    for (let i = 0; i < 4; i++) {
      expect(await requested()).toHaveLength(Math.min(i + 2, 4));
      FakeXhr.sent[i]!.respond(200);
    }

    await expect(result).resolves.toBeUndefined();
    const bodies = FakeXhr.sent.map((xhr) => xhr.body);
    expect(bodies.map((body) => body.size)).toEqual([4, 4, 4, 2]);
    await expect(new Blob(bodies).text()).resolves.toBe('aaaabbbbccccdd');
  });

  it('UP-5: on resume, sends only the parts the API listed', async () => {
    const result = send({
      storedParts: [
        { partNumber: 1, size: 4 },
        { partNumber: 3, size: 4 },
      ],
      parts: [part(2), part(4)],
    });
    expect(await requested()).toEqual(['/2', '/4']);
    for (const xhr of FakeXhr.sent) xhr.respond(200);

    await expect(result).resolves.toBeUndefined();
    expect(onProgress).toHaveBeenNthCalledWith(1, 8);
    expect(onProgress).toHaveBeenLastCalledWith(14);
  });

  it('UP-8: every progress event reports the total across parts, stored ones included', async () => {
    void send({
      storedParts: [{ partNumber: 1, size: 4 }],
      parts: [2, 3, 4].map(part),
    });
    const [second, third] = FakeXhr.sent;
    second!.progress(1);
    third!.progress(2);
    second!.progress(3);
    second!.respond(200);
    await requested();
    third!.fail(); // Its 2 bytes no longer count.
    await requested();

    expect(onProgress.mock.calls.flat()).toEqual([4, 5, 7, 9, 10, 8]);
  });

  it('UP-5: retries a failed part after 1, 2 and 4 s, then rejects and aborts the other', async () => {
    const result = send();
    for (const [i, delay] of [1000, 2000, 4000].entries()) {
      FakeXhr.sent.at(i && -1)!.fail();
      expect(await requested(delay - 1)).toHaveLength(i + 2);
      expect((await requested(1)).at(-1)).toBe('/1');
    }
    expect(FakeXhr.sent[1]!.aborted).toBe(false);
    FakeXhr.sent.at(-1)!.fail();

    await expect(result).resolves.toMatchObject({ status: 0 });
    expect(FakeXhr.sent[1]!.aborted).toBe(true);
    expect(await requested(60_000)).toHaveLength(5);
  });

  it.each([500, 503])('UP-5: a %i is retried after 1 s', async (status) => {
    void send();
    FakeXhr.sent[0]!.respond(status);

    expect(await requested(999)).toEqual(['/1', '/2']);
    expect(await requested(1)).toEqual(['/1', '/2', '/1']);
  });

  it.each([400, 403, 499])('UP-5: a %i is not retried', async (status) => {
    const result = send();
    FakeXhr.sent[0]!.respond(status);

    await expect(result).resolves.toMatchObject({ status });
    expect(await requested(60_000)).toHaveLength(2);
  });

  it('US-6: logs each retry, but not a final failure, without the URL or file name', async () => {
    const result = send();
    for (const [i, status] of [503, 500, 503, 503].entries()) {
      FakeXhr.sent.at(i && -1)!.respond(status);
      await requested(4000);
    }

    await expect(result).resolves.toMatchObject({ status: 503 });
    const message = 'Retrying a part:';
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      [message, { partNumber: 1, status: 503, attempt: 1 }],
      [message, { partNumber: 1, status: 500, attempt: 2 }],
      [message, { partNumber: 1, status: 503, attempt: 3 }],
    ]);
  });

  it('UP-5: aborting stops the parts in flight and a waiting retry', async () => {
    const controller = new AbortController();
    const result = send({}, controller.signal);
    FakeXhr.sent[0]!.fail();
    await requested();
    controller.abort();

    await expect(result).resolves.toBe(controller.signal.reason);
    expect(FakeXhr.sent[1]!.aborted).toBe(true);
    expect(await requested(60_000)).toHaveLength(2);
  });
});
