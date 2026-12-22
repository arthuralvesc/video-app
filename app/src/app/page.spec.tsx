import { cleanup, render, screen } from '@testing-library/react';
import LibraryPage from './page';

const token = 'eyJ.session-token.secret';
const getToken = vi.fn(() => Promise.resolve(token));
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken }) }));

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LibraryPage', () => {
  it('AC-1: shows the empty library and a link to upload after GET /me succeeds', async () => {
    fetchMock.mockResolvedValue(Response.json({ userId: 'user_1' }));

    render(<LibraryPage />);

    expect(screen.getByText(/loading/i)).toBeDefined();
    expect(await screen.findByText('No videos yet')).toBeDefined();
    const upload = screen.getByRole('link', { name: 'Upload video' });
    expect(upload.getAttribute('href')).toBe('/upload');
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:4000/me');
  });

  it('AC-1: shows an error, without the token or response body, when GET /me fails', async () => {
    const body = 'response-body-secret';
    fetchMock.mockResolvedValue(new Response(body, { status: 500 }));
    const output: unknown[][] = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => {
        output.push(args);
      });
    }

    render(<LibraryPage />);

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.queryByText('No videos yet')).toBeNull();
    const printed = output.map((args) => args.map(String).join(' ')).join('\n');
    expect(printed).not.toContain(token);
    expect(printed).not.toContain(body);
    expect(document.body.textContent).not.toContain(body);
  });
});
