import { inspect } from 'node:util';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { FakeXhr } from '@/lib/upload/fake-xhr';
import { UploadForm } from './upload-form';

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
const fetchMock = vi.fn<typeof fetch>();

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

const open = () => render(<UploadForm />);

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>('button', { name });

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
  const view = open();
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
  vi.stubGlobal('fetch', fetchMock);
  FakeXhr.install();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a new upload', () => {
  it('UP-1: Upload needs a file and a title, and cannot be pressed twice', async () => {
    open();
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

  it('UP-8: shows the percentage and MB sent, then that the upload is complete', async () => {
    await start();
    expect(warnsBeforeLeaving()).toBe(true);
    const bar = await screen.findByRole('progressbar');
    expect(screen.getByText('0% · 0.0 MB of 0.3 MB')).toBeDefined();

    act(() => FakeXhr.sent[0]!.progress(150_000));
    expect(await screen.findByText('60% · 0.1 MB of 0.3 MB')).toBeDefined();
    expect(bar.getAttribute('aria-valuenow')).toBe('60');

    answer([200, { videoId: id, state: 'UPLOADED', sizeBytes: file.size }]);
    respond(200, 200);
    expect(await screen.findByText('Upload complete')).toBeDefined();
    const library = screen.getByRole('link', { name: /library/i });
    expect(library.getAttribute('href')).toBe('/');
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
      open();
      choose();
      fireEvent.click(button('Upload'));

      expect((await screen.findByRole('alert')).textContent).toMatch(message);
      expect(button('Upload').disabled).toBe(false);
      expect(FakeXhr.sent).toHaveLength(0);
    },
  );
});

it('US-6: an interrupted upload is logged with the video and stage, never the title, file name, token or URL', async () => {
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
      { videoId: id, stage: 'send', error: 'PartError', status: 403 },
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

  it('UP-5: while the upload starts, sends nothing', async () => {
    let answerStart!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((r) => (answerStart = r)));
    const { unmount } = open();
    choose();
    fireEvent.click(button('Upload'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    unmount();
    answerStart(Response.json(started, { status: 201 }));

    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(FakeXhr.sent).toHaveLength(0);
  });
});
