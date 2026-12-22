import { Logger } from '@nestjs/common';
import { loadSettings } from '../../lib/settings/settings.js';
import { WorkerWaker } from './worker-waker.js';

const settings = loadSettings({
  NODE_ENV: 'test',
  WORKER_URL: 'http://worker:4001/',
});

/** Answers each request in turn with a status, or refuses the connection. */
function worker(...answers: (number | 'refused')[]) {
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    init.signal?.throwIfAborted();
    requests.push(`${init.method} ${url.href}`);
    const answer = answers[requests.length - 1] ?? 'refused';
    if (answer === 'refused') throw new TypeError('secret address');
    return new Response(null, { status: answer });
  });
  return requests;
}

describe('WorkerWaker (plan #13)', () => {
  const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();

  beforeEach(() => error.mockClear());
  afterEach(() => vi.unstubAllGlobals());

  it('tries again after a refused connection and after a redirect', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const requests = worker('refused', 302, 202);

    await new WorkerWaker(settings).wake('video-1', 'NORMALIZE');

    expect(requests).toEqual(Array(3).fill('POST http://worker:4001/wake'));
    expect(timeout.mock.calls).toEqual([[2_000], [2_000], [2_000]]);
    expect(error).not.toHaveBeenCalled();
  });

  it('gives up after 3 tries, and logs only the error name (US-6)', async () => {
    const requests = worker(500, 500, 'refused', 202);

    await new WorkerWaker(settings).wake('video-1', 'NORMALIZE');

    expect(requests).toHaveLength(3);
    expect(error.mock.calls).toEqual([
      [
        {
          event: 'worker.wake_failed',
          videoId: 'video-1',
          stage: 'NORMALIZE',
          error: 'TypeError',
        },
      ],
    ]);
  });

  it('stops trying when the API shuts down', async () => {
    const requests = worker('refused', 'refused', 'refused');
    const waker = new WorkerWaker(settings);
    const waking = waker.wake('video-1', 'NORMALIZE');
    await vi.waitFor(() => expect(requests).toHaveLength(1));

    waker.onModuleDestroy();
    await waking;

    expect(requests).toHaveLength(1);
  });
});
