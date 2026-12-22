import { inspect } from 'node:util';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import type { NextRouter } from 'next/router';
import { FakeXhr } from '@/lib/upload/fake-xhr';
import UploadPage from './page';

const getToken = vi.fn(() => Promise.resolve('session-secret'));
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken }) }));

const id = '3f0c8a52-6a0e-4c0b-9a57-0d8f3a1b2c4d';
const file = new File(['x'.repeat(250_000)], 'private-name.mp4', {
  type: 'video/mp4',
});
const part = (partNumber: number) => ({
  partNumber,
  url: `https://storage.example/${partNumber}?X-Amz-Signature=secret`,
});
const started = {
  videoId: id,
  partSize: 200_000,
  maxPartsInFlight: 2,
  parts: [part(1), part(2)],
};
const resumed = {
  ...started,
  storedParts: [{ partNumber: 1, size: 200_000 }],
  parts: [part(2)],
};
const video = {
  title: 'My title',
  sizeBytes: file.size,
  state: 'PENDING_UPLOAD',
  isOwner: true,
};
const fetchMock = vi.fn<typeof fetch>();

/** Without a router, Next's Link ignores clicks. */
const push = vi.fn();
const router = { push, prefetch: () => Promise.resolve() };

/** The API's answers, in order. */
function answer(...answers: [status: number, body?: unknown][]) {
  for (const [status, body = {}] of answers)
    fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
}

const calls = () =>
  fetchMock.mock.calls.map(
    ([url, init]) =>
      `${init?.method ?? 'GET'} ${new URL(url as string).pathname}`,
  );

const open = async (video?: string | string[]) =>
  render(
    <RouterContext value={router as unknown as NextRouter}>
      {await UploadPage({ searchParams: Promise.resolve({ video }) })}
    </RouterContext>,
  );

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>('button', { name });

const backLink = () => screen.getByRole('link', { name: 'Back to library' });

const choose = (chosen = file) =>
  fireEvent.change(screen.getByLabelText(/file/i), {
    target: { files: [chosen] },
  });

/** Waits for the page to have sent this many parts in all. */
const sent = (count: number) =>
  waitFor(() => expect(FakeXhr.sent).toHaveLength(count));

/** Storage's answer to each part sent, in order. */
const respond = (...statuses: number[]) =>
  act(() => statuses.forEach((status, i) => FakeXhr.sent[i]!.respond(status)));

/** Starts an upload and waits for both parts to be on their way. */
async function start() {
  answer([201, started]);
  const view = await open();
  choose();
  fireEvent.click(button('Upload'));
  await sent(2);
  return view;
}

/** Whether the browser would ask before leaving the page. */
function warnsBeforeLeaving() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  fetchMock.mockReset();
  push.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  FakeXhr.install();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a new upload', () => {
  it('UP-1: Upload needs a file and a title, and cannot be pressed twice', async () => {
    await open();
    expect(button('Upload').disabled).toBe(true);

    choose();
    const title = screen.getByLabelText<HTMLInputElement>('Title');
    expect(title.value).toBe('private-name');
    expect(button('Upload').disabled).toBe(false);
    fireEvent.change(title, { target: { value: ' ' } });
    expect(button('Upload').disabled).toBe(true);

    fireEvent.change(title, { target: { value: 'My title' } });
    answer([201, started]);
    fireEvent.click(button('Upload'));
    expect(button('Upload').disabled).toBe(true);
    fireEvent.click(button('Upload'));
    await sent(2);
    expect(calls()).toEqual(['POST /videos']);
    expect(fetchMock.mock.calls[0]![1]?.body).toContain('"My title"');
  });

  it('UP-1: the file and the title cannot change while the upload starts', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}));
    await open();
    choose();
    const inputs = [
      screen.getByLabelText<HTMLInputElement>('Video file'),
      screen.getByLabelText<HTMLInputElement>('Title'),
    ];
    expect(inputs.map((input) => input.disabled)).toEqual([false, false]);
    fireEvent.click(button('Upload'));
    expect(inputs.map((input) => input.disabled)).toEqual([true, true]);
  });

  it('UP-8: shows the percentage and MB sent, then that the upload is complete', async () => {
    await start();
    expect(window.location.pathname + window.location.search).toBe(
      `/upload?video=${id}`,
    );
    expect(warnsBeforeLeaving()).toBe(true);
    const bar = await screen.findByRole('progressbar');
    expect(screen.getByText('0% · 0.0 MB of 0.3 MB')).toBeDefined();

    act(() => FakeXhr.sent[0]!.progress(150_000));
    expect(await screen.findByText('60% · 0.1 MB of 0.3 MB')).toBeDefined();
    expect(bar.getAttribute('aria-valuenow')).toBe('60');

    answer([200, { videoId: id, state: 'UPLOADED', sizeBytes: file.size }]);
    respond(200, 200);
    expect(await screen.findByText('Upload complete')).toBeDefined();
    expect(warnsBeforeLeaving()).toBe(false);
    expect(calls()).toEqual(['POST /videos', `POST /videos/${id}/complete`]);
  });

  it.each([
    [400, /video file of at most 10 GB.*title of 1 to 100 characters/],
    [500, /could not start/i],
  ])(
    'UP-1: a %i when starting shows a message, sends nothing and allows another try',
    async (status, message) => {
      answer([status]);
      await open();
      choose();
      fireEvent.click(button('Upload'));

      expect((await screen.findByRole('alert')).textContent).toMatch(message);
      expect(button('Upload').disabled).toBe(false);
      expect(FakeXhr.sent).toHaveLength(0);
    },
  );
});

it('US-6: an interrupted upload is logged with the video, stage and attempt, never the title, file name, token or URL', async () => {
  await start();
  respond(200, 403); // A 403 from storage isn't retried.
  expect(await screen.findByText(/interrupted/i)).toBeDefined();
  expect(warnsBeforeLeaving()).toBe(false);

  const logged = [console.warn, console.error].flatMap(
    (log) => vi.mocked(log).mock.calls,
  );
  expect(logged).toEqual([
    [
      'Upload failed:',
      {
        videoId: id,
        stage: 'send',
        attempt: 1,
        error: 'PartError',
        status: 403,
      },
    ],
  ]);
  expect(
    inspect(logged, { depth: null, showHidden: true, getters: true }),
  ).not.toMatch(/secret|private-name/);
});

describe('leaving the page', () => {
  it('UP-5: aborts the parts in flight', async () => {
    const { unmount } = await start();
    unmount();
    expect(FakeXhr.sent.map((xhr) => xhr.aborted)).toEqual([true, true]);
  });

  it('UP-5: while the upload starts, sends nothing and keeps the new address', async () => {
    let answerStart!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => (answerStart = r)));
    const { unmount } = await open();
    choose();
    fireEvent.click(button('Upload'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    unmount();
    answerStart(Response.json(started, { status: 201 }));

    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(FakeXhr.sent).toHaveLength(0);
    expect(window.location.search).toBe('');
  });
});

describe('Back to library', () => {
  /** Clicks the link, answering the question if there is one. */
  function goBack(leave = false) {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(leave);
    fireEvent.click(backLink());
    return confirm;
  }

  it.each([
    ['no video', undefined, []],
    ['an unfinished upload', id, [200, video]],
    ['a finished upload', id, [200, { ...video, state: 'READY' }]],
    ['an unknown video', id, [404]],
    ['a failure', id, [500]],
  ] as const)(
    'UP-5: with %s, goes to the library without asking',
    async (_, videoId, reply) => {
      if (reply.length) answer([...reply]);
      await open(videoId);
      expect(backLink().getAttribute('href')).toBe('/');
      await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
      expect(goBack()).not.toHaveBeenCalled();
      expect(push).toHaveBeenCalledOnce();
      expect(push.mock.calls[0]![0]).toBe('/');
    },
  );

  it.each([
    ['is interrupted', [200, 403], [], /interrupted/i],
    ['completes', [200, 200], [[200]], 'Upload complete'],
    ['is too large', [200, 200], [[400]], /larger than 10 GB/],
  ] as const)(
    'UP-5: once the upload %s, goes to the library without asking',
    async (_, storage, api, message) => {
      await start();
      answer(...api.map(([status]): [number] => [status]));
      respond(...storage);
      await screen.findByText(message);
      expect(goBack()).not.toHaveBeenCalled();
      expect(push).toHaveBeenCalledOnce();
    },
  );

  it('UP-5: while uploading, asks first, and staying keeps the upload going', async () => {
    await start();
    await screen.findByRole('progressbar');
    expect(goBack(false)).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/upload will stop.*resume.*within 7 days/),
    );
    expect(push).not.toHaveBeenCalled();
    expect(FakeXhr.sent.map((xhr) => xhr.aborted)).toEqual([false, false]);

    goBack(true);
    expect(push).toHaveBeenCalledOnce();
  });
});

describe('an interrupted upload', () => {
  const resume = () => fireEvent.click(button('Resume'));

  /** A 403 from storage isn't retried, so it interrupts at once. */
  async function interrupt() {
    await start();
    respond(200, 403);
    await screen.findByText(/interrupted/i);
  }

  it('UP-5: Resume reuses the file and sends only the missing part', async () => {
    await interrupt();
    answer([200, resumed], [200]);
    resume();
    await sent(3);
    expect(FakeXhr.sent[2]!.url).toBe(part(2).url);
    expect(FakeXhr.sent[2]!.body.size).toBe(50_000);
    act(() => FakeXhr.sent[2]!.respond(200));
    expect(await screen.findByText('Upload complete')).toBeDefined();
  });

  it('UP-5: the log counts each Resume as another attempt', async () => {
    await interrupt();
    for (const failures of [2, 3]) {
      answer([500]);
      resume();
      await waitFor(() =>
        expect(console.error).toHaveBeenCalledTimes(failures),
      );
      await screen.findByText(/interrupted/i);
    }
    expect(
      vi.mocked(console.error).mock.calls.map(([, entry]) => entry),
    ).toMatchObject([
      { stage: 'send', attempt: 1 },
      { stage: 'resume', attempt: 2 },
      { stage: 'resume', attempt: 3 },
    ]);
  });

  it('UP-5: a 409 on Resume says the upload expired and links to a new one', async () => {
    await interrupt();
    answer([409]);
    resume();
    expect(await screen.findByText(/this upload has expired/i)).toBeDefined();
    const again = screen.getByRole('link', { name: 'Start again.' });
    expect(again.getAttribute('href')).toBe('/upload');
  });

  it('UP-5: a 404 on Resume says the upload was not found', async () => {
    await interrupt();
    answer([404]);
    resume();
    expect(await screen.findByText('Upload not found')).toBeDefined();
  });

  it('UP-5: when the answer to complete is lost, Resume only completes again', async () => {
    await start();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    respond(200, 200);
    await screen.findByText(/interrupted/i);
    answer([200]);
    resume();
    expect(await screen.findByText('Upload complete')).toBeDefined();
    expect(calls().slice(1)).toEqual([
      `POST /videos/${id}/complete`,
      `POST /videos/${id}/complete`,
    ]);
  });

  it('UP-5: a 409 when completing interrupts, and Resume finds out whether it expired', async () => {
    await start();
    answer([409], [409], [409]);
    respond(200, 200);
    await screen.findByText(/interrupted/i);
    resume();
    expect(await screen.findByText(/this upload has expired/i)).toBeDefined();
  });

  it('UP-2: a 400 when completing says the file is larger than 10 GB', async () => {
    await start();
    answer([400]);
    respond(200, 200);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('The file is larger than 10 GB');
  });
});

describe('opening /upload?video=<id>', () => {
  it('UP-5: asks for the same file, then sends only the missing part', async () => {
    answer([200, video], [200, resumed], [200]);
    await open(id);
    expect(await screen.findByText('My title')).toBeDefined();
    expect(screen.getByText('0.3 MB')).toBeDefined();
    expect(
      screen.getByLabelText('Choose the same file to continue'),
    ).toBeDefined();

    choose();
    await sent(1);
    expect(FakeXhr.sent[0]!.url).toBe(part(2).url);
    respond(200);
    expect(await screen.findByText('Upload complete')).toBeDefined();
    expect(calls()).toEqual([
      `GET /videos/${id}`,
      `GET /videos/${id}/upload`,
      `POST /videos/${id}/complete`,
    ]);
  });

  // Going Back or Forward to an upload started here: Next still renders
  // /upload, without the ID.
  it.each([
    [id, 'Choose the same file to continue', 1],
    ['..', 'Upload not found', 0],
  ])(
    'UP-5: with only the address naming the video %s, shows "%s"',
    async (inAddress, message, requests) => {
      answer([200, video]);
      window.history.replaceState(null, '', `/upload?video=${inAddress}`);
      await open();
      expect(await screen.findByText(message)).toBeDefined();
      expect(screen.queryByRole('button', { name: 'Upload' })).toBeNull();
      expect(calls()).toHaveLength(requests);
    },
  );

  it('UP-5: refuses a file of another size and sends nothing', async () => {
    answer([200, video]);
    await open(id);
    await screen.findByText('My title');
    choose(new File(['x'], 'other.mp4'));
    expect(screen.getByRole('alert').textContent).toBe(
      "This isn't the same file",
    );
    expect(calls()).toHaveLength(1);
  });

  it.each([
    [200, { ...video, state: 'UPLOADED' }, 'This upload is already finished'],
    [200, { ...video, state: 'READY' }, 'This upload is already finished'],
    [200, { ...video, isOwner: false, state: 'READY' }, 'Upload not found'],
    [404, {}, 'Upload not found'],
    [500, {}, 'Could not load this upload. Refresh the page to try again.'],
  ])('AC-3: a %i with %o shows "%s"', async (status, body, message) => {
    answer([status, body]);
    await open(id);
    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });

  it.each([
    { video: '..' },
    { video: '../me' },
    { video: '' },
    { video: `${id}/upload` },
    { video: [id, id] },
  ])(
    'AC-3: the invalid ID $video is not found, without calling the API',
    async ({ video }) => {
      await open(video);
      expect(screen.getByRole('alert').textContent).toBe('Upload not found');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
