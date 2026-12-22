import { inspect } from 'node:util';
import { FakeXhr } from './fake-xhr';
import { completeUpload, startUpload, titleFromFileName } from './upload';

const file = new File(['aaaabb'], 'private-name.mp4', { type: 'video/mp4' });
const getToken = () => Promise.resolve('token');
const fetchMock = vi.fn<typeof fetch>();
const signedUrl = 'https://storage.example/2?X-Amz-Signature=secret';
const resumed = {
  videoId: 'v1',
  partSize: 4,
  maxPartsInFlight: 2,
  storedParts: [{ partNumber: 1, size: 4 }],
  parts: [{ partNumber: 2, url: signedUrl }],
};
const completed = { videoId: 'v1', state: 'UPLOADED', sizeBytes: 6 };

/** The API's answers, in order. */
function answer(...answers: [status: number, body: unknown][]) {
  for (const [status, body] of answers)
    fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
}

const calls = () =>
  fetchMock.mock.calls.map(
    ([url, init]) =>
      `${init?.method ?? 'GET'} ${new URL(url as string).pathname}`,
  );

const complete = (videoId = 'v1') =>
  completeUpload({ videoId, file, getToken, onProgress: vi.fn() });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  FakeXhr.install();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('UP-1: starting declares the title, size and type to the API', async () => {
  answer([201, resumed]);
  await expect(startUpload(file, 'My title', getToken)).resolves.toEqual(
    resumed,
  );

  const init = fetchMock.mock.calls[0]![1];
  expect(calls()).toEqual(['POST /videos']);
  expect(new Headers(init?.headers).get('Content-Type')).toBe(
    'application/json',
  );
  expect(JSON.parse(init?.body as string)).toEqual({
    title: 'My title',
    sizeBytes: 6,
    contentType: 'video/mp4',
  });
});

describe('completeUpload', () => {
  const twice = [
    'POST /videos/v1/complete',
    'GET /videos/v1/upload',
    'POST /videos/v1/complete',
  ];

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('UP-5: a 409 leads to a warning, one resume, the missing parts and a second complete', async () => {
    answer([409, {}], [200, resumed], [200, completed]);
    const result = complete();
    await vi.waitFor(() => expect(FakeXhr.sent).toHaveLength(1));
    expect(calls()).toHaveLength(2);
    FakeXhr.sent[0]!.respond(200);

    await expect(result).resolves.toEqual(completed);
    expect(FakeXhr.sent[0]!.url).toBe(signedUrl);
    expect(calls()).toEqual(twice);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      [
        'Resuming an incomplete upload:',
        { videoId: 'v1', stage: 'upload', attempt: 1 },
      ],
    ]);
  });

  it('UP-5: a second 409 rejects', async () => {
    answer([409, {}], [200, { ...resumed, parts: [] }], [409, {}]);
    await expect(complete()).rejects.toMatchObject({ status: 409 });
    expect(calls()).toEqual(twice);
  });

  it('UP-5: resume and complete encode the video ID in the path', async () => {
    answer([409, {}], [200, { ...resumed, parts: [] }], [200, completed]);
    await complete('../me?x=');
    expect(calls()).toEqual([
      'POST /videos/..%2Fme%3Fx%3D/complete',
      'GET /videos/..%2Fme%3Fx%3D/upload',
      'POST /videos/..%2Fme%3Fx%3D/complete',
    ]);
  });

  it('UP-2: a 400 rejects at once', async () => {
    answer([400, {}]);
    await expect(complete()).rejects.toMatchObject({ status: 400 });
    expect(calls()).toHaveLength(1);
  });
});

it('US-6: errors and the console never contain the signed URL, title or file name', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
    (level) => vi.spyOn(console, level).mockImplementation(() => {}),
  );
  const caught = (error: unknown) => error;
  answer([400, { message: 'My title' }], [409, {}], [200, resumed]);
  const errors: unknown[] = [
    await startUpload(file, 'My title', getToken).catch(caught),
  ];
  const result = complete().catch(caught);
  await vi.waitFor(() => expect(FakeXhr.sent).toHaveLength(1));
  FakeXhr.sent[0]!.respond(403);
  errors.push(await result);

  for (const error of errors) {
    expect(error).toBeInstanceOf(Error);
    expect(`${(error as Error).stack} ${JSON.stringify(error)}`).not.toMatch(
      /secret|My title|private-name/,
    );
  }
  const logged = spies.flatMap((spy) => spy.mock.calls);
  expect(
    inspect(logged, { depth: null, showHidden: true, getters: true }),
  ).not.toMatch(/secret|My title|private-name/);
});

it.each([
  ['holiday.2026.mp4', 'holiday.2026'],
  [' talk .mov', 'talk'],
  ['no extension', 'no extension'],
  ['.mp4', ''],
  [`${'a'.repeat(120)}.mp4`, 'a'.repeat(100)],
  [`${'a'.repeat(99)}😀.mp4`, 'a'.repeat(99)],
])('AC-5: the file name %s suggests the title "%s"', (name, title) => {
  expect(titleFromFileName(name)).toBe(title);
});
