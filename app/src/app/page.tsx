'use client';

import { useAuth } from '@clerk/nextjs';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

type State = 'loading' | 'ready' | 'error';

export default function LibraryPage() {
  const { getToken } = useAuth();
  const [state, setState] = useState<State>('loading');

  useEffect(() => {
    let active = true;
    // GET /me proves the API accepts the session token. Listing videos is #11.
    apiFetch<{ userId: string }>('/me', () => getToken())
      .then(() => {
        if (active) setState('ready');
      })
      .catch((error: unknown) => {
        // ApiError carries only the status; the token and body never get here.
        console.error('Could not load the library:', error);
        if (active) setState('error');
      });
    return () => {
      active = false;
    };
  }, [getToken]);

  return (
    <main className="mx-auto max-w-4xl p-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Library</h1>
        <button
          type="button"
          disabled
          className="rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50"
        >
          Upload video
        </button>
      </div>
      {state === 'loading' && <p className="text-gray-500">Loading…</p>}
      {state === 'error' && (
        <p role="alert" className="text-red-600">
          Could not load your library. Refresh the page to try again.
        </p>
      )}
      {state === 'ready' && <p className="text-gray-500">No videos yet</p>}
    </main>
  );
}
