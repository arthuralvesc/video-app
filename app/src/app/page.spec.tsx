import { inspect } from 'node:util';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import LibraryPage from './page';

const token = 'eyJ.session-token.secret';
const getToken = vi.fn(() => Promise.resolve(token));
/** Undefined until Clerk has loaded. */
let userId: string | undefined;
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken, userId }) }));

const fetchMock = vi.fn<typeof fetch>();

const video = (title: string, state = 'READY', isOwner = true) => ({
  id: `id-of-${title}`,
  title,
  state,
  isOwner,
  createdAt: '2026-03-09T12:00:00.000Z',
});

/** The API's next answer: one page of videos. */
const answer = (videos: unknown[], nextCursor: string | null = null) =>
  fetchMock.mockResolvedValueOnce(Response.json({ videos, nextCursor }));

const urls = () => fetchMock.mock.calls.map(([url]) => url);

const titles = () =>
  screen
    .getAllByRole('listitem')
    .map((row) => row.querySelector('p')?.textContent);

const loadMore = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Load more' });

/** Lets pending requests and the updates they cause finish. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve)));

/** Collects everything printed to the console. */
function captureConsole() {
  const output: unknown[] = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, level).mockImplementation((...args) => {
      output.push(...args);
    });
  return output;
}

beforeEach(() => {
  userId = 'user-1';
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LibraryPage', () => {
  it('AC-1: shows the empty library and a link to upload', async () => {
    answer([]);
    render(<LibraryPage />);

    expect(screen.getByText(/loading/i)).toBeDefined();
    expect(await screen.findByText('No videos yet')).toBeDefined();
    const upload = screen.getByRole('link', { name: 'Upload video' });
    expect(upload.getAttribute('href')).toBe('/upload');
    expect(urls()).toEqual(['http://localhost:4000/videos']);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['PENDING_UPLOAD', 'Upload not finished'],
    ['UPLOADED', 'Uploaded'],
    ['PROCESSING', 'Processing'],
    ['READY', 'Ready'],
    ['FAILED', 'Failed'],
  ])(
    'AC-2: lists the title, the state %s as "%s" and the date',
    async (state, words) => {
      answer([video('Talk', state)]);
      render(<LibraryPage />);

      const row = await screen.findByRole('listitem');
      expect(row.textContent).toContain('Talk');
      expect(row.textContent).toContain(`${words} · Mar 9, 2026`);
      expect(screen.queryByText('No videos yet')).toBeNull();
    },
  );

  it("UP-5: only the caller's own pending uploads can be resumed", async () => {
    answer([
      video('mine', 'PENDING_UPLOAD'),
      video('uploaded', 'UPLOADED'),
      video('ready'),
      // The API never lists these to others; the page doesn't rely on it.
      video('theirs', 'PENDING_UPLOAD', false),
    ]);
    render(<LibraryPage />);

    const resume = await screen.findByRole('link', { name: 'Resume' });
    expect(resume.getAttribute('href')).toBe('/upload?video=id-of-mine');
  });

  it('US-6: when the user changes, nothing of the previous one stays or arrives late', async () => {
    answer([video('private-title', 'PENDING_UPLOAD')], 'cursor-1');
    const { rerender } = render(<LibraryPage />);
    await screen.findByText('private-title');
    let respond!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => (respond = resolve)),
    );
    fireEvent.click(loadMore());

    userId = 'user-2';
    answer([video('other')], 'cursor-1');
    rerender(<LibraryPage />);
    expect(screen.queryByText('private-title')).toBeNull();
    await screen.findByText('other');
    expect(loadMore().disabled).toBe(false);

    respond(Response.json({ videos: [video('late')], nextCursor: null }));
    await settle();
    expect(titles()).toEqual(['other']);
  });

  it('AC-2: asks for the videos once, when the user is known', async () => {
    userId = undefined;
    const { rerender } = render(<LibraryPage />);
    await settle();
    expect(screen.getByText(/loading/i)).toBeDefined();
    expect(urls()).toEqual([]);

    userId = 'user-1';
    answer([video('a')]);
    rerender(<LibraryPage />);
    await screen.findByText('a');
    expect(urls()).toEqual(['http://localhost:4000/videos']);
  });

  it('AC-2: Load more appends the next page once, and disappears on the last one', async () => {
    answer([video('a'), video('b')], 'cursor-1');
    render(<LibraryPage />);
    await screen.findByText('a');

    let respond!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => (respond = resolve)),
    );
    fireEvent.click(loadMore());
    expect(loadMore().disabled).toBe(true);
    fireEvent.click(loadMore());
    respond(Response.json({ videos: [video('c')], nextCursor: 'cursor-2' }));
    await screen.findByText('c');
    expect(titles()).toEqual(['a', 'b', 'c']);

    answer([video('d')]);
    fireEvent.click(loadMore());
    await screen.findByText('d');
    expect(titles()).toEqual(['a', 'b', 'c', 'd']);
    expect(screen.queryByRole('button')).toBeNull();
    expect(urls()).toEqual([
      'http://localhost:4000/videos',
      'http://localhost:4000/videos?cursor=cursor-1',
      'http://localhost:4000/videos?cursor=cursor-2',
    ]);
  });

  it('AC-2: when Load more fails, the videos stay and it can be tried again', async () => {
    const output = captureConsole();
    answer([video('private-title')], 'cursor-1');
    render(<LibraryPage />);
    await screen.findByText('private-title');

    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 503 }));
    fireEvent.click(loadMore());
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not load more videos. Try again.',
    );
    expect(titles()).toEqual(['private-title']);
    expect(inspect(output)).toContain('503');
    expect(inspect(output)).not.toContain('private-title');

    answer([video('next')]);
    fireEvent.click(loadMore());
    await screen.findByText('next');
    expect(titles()).toEqual(['private-title', 'next']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(urls()[2]).toBe(urls()[1]);
  });

  it.each([
    ['the API answers 500', 500],
    ['the answer is not JSON', 200], // The parser's message quotes it.
  ])(
    'AC-1, US-6: shows an error, without the token or response body, when %s',
    async (_, status) => {
      const output = captureConsole();
      fetchMock.mockResolvedValue(new Response('body-secret', { status }));
      render(<LibraryPage />);

      expect(await screen.findByRole('alert')).toBeDefined();
      expect(screen.queryByText('No videos yet')).toBeNull();
      const printed = inspect(output, { depth: null });
      expect(printed).toContain('error:');
      expect(printed).not.toContain(token);
      expect(printed).not.toContain('body-secret');
      expect(document.body.textContent).not.toContain('body-secret');
    },
  );
});
