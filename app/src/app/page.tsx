'use client';

import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, apiFetch, type GetToken } from '@/lib/api';

const stateNames = {
  PENDING_UPLOAD: 'Upload not finished',
  UPLOADED: 'Uploaded',
  PROCESSING: 'Processing',
  READY: 'Ready',
  FAILED: 'Failed',
};

/** The part of each video in `GET /videos` this page needs. */
type Video = {
  id: string;
  title: string;
  state: keyof typeof stateNames;
  createdAt: string;
  isOwner: boolean;
};

type VideoPage = { videos: Video[]; nextCursor: string | null };

const fetchPage = (getToken: GetToken, cursor?: string) =>
  apiFetch<VideoPage>(
    cursor ? `/videos?${new URLSearchParams({ cursor })}` : '/videos',
    getToken,
  );

const loading = <p className="text-gray-500">Loading…</p>;

export default function LibraryPage() {
  /** Undefined until Clerk has loaded. */
  const { userId } = useAuth();
  return (
    <main className="mx-auto max-w-4xl p-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Library</h1>
        <Link
          href="/upload"
          className="rounded bg-blue-600 px-4 py-2 text-white"
        >
          Upload video
        </Link>
      </div>
      {/* A new key drops the previous user's videos and late answers (US-6). */}
      {userId ? <VideoList key={userId} /> : loading}
    </main>
  );
}

/** Every ready video and the user's own, newest first (AC-2). */
function VideoList() {
  const { getToken } = useAuth();
  /** The pages loaded so far, as one. */
  const [library, setLibrary] = useState<VideoPage>();
  const [loadingMore, setLoadingMore] = useState(false);
  /** Failures in a row. */
  const [failures, setFailures] = useState(0);

  useEffect(() => {
    let active = true;
    fetchPage(getToken)
      .then((first) => {
        if (!active) return;
        setLibrary(first);
        setFailures(0);
      })
      .catch((error: unknown) => {
        logFailure('first page', 1, error);
        if (active) setFailures(1);
      });
    return () => {
      active = false;
    };
  }, [getToken]);

  async function loadMore(cursor: string) {
    setLoadingMore(true);
    try {
      const next = await fetchPage(getToken, cursor);
      // Appends only where this page belongs, so no video is ever listed twice.
      setLibrary((shown) =>
        shown?.nextCursor === cursor
          ? { ...next, videos: [...shown.videos, ...next.videos] }
          : shown,
      );
      setFailures(0);
    } catch (error) {
      logFailure('next page', failures + 1, error);
      setFailures(failures + 1);
    } finally {
      setLoadingMore(false);
    }
  }

  const cursor = library?.nextCursor;
  return (
    <>
      {!library && failures === 0 && loading}
      {!library && failures > 0 && (
        <p role="alert" className="text-red-600">
          Could not load your library. Refresh the page to try again.
        </p>
      )}
      {library?.videos.length === 0 && (
        <p className="text-gray-500">No videos yet</p>
      )}
      {library && library.videos.length > 0 && (
        <ul className="divide-y">
          {library.videos.map((video) => (
            <VideoRow key={video.id} video={video} />
          ))}
        </ul>
      )}
      {cursor && (
        <div className="mt-6">
          {failures > 0 && !loadingMore && (
            <p role="alert" className="mb-2 text-red-600">
              Could not load more videos. Try again.
            </p>
          )}
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore(cursor)}
            className="rounded border px-4 py-2 disabled:opacity-50"
          >
            Load more
          </button>
        </div>
      )}
    </>
  );
}

function VideoRow({ video }: { video: Video }) {
  const date = new Date(video.createdAt);
  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="font-semibold break-words">{video.title}</p>
        <p className="text-gray-500">
          {stateNames[video.state]} ·{' '}
          <time dateTime={video.createdAt}>
            {date.toLocaleDateString('en-US', { dateStyle: 'medium' })}
          </time>
        </p>
      </div>
      {video.isOwner && video.state === 'PENDING_UPLOAD' && (
        <Link
          href={`/upload?video=${video.id}`}
          className="text-blue-600 underline"
        >
          Resume
        </Link>
      )}
    </li>
  );
}

/** Only the error's name and status: a message could quote the response, with
 * its titles (US-6). */
function logFailure(stage: string, attempt: number, error: unknown) {
  console.error('Could not load the library:', {
    stage,
    attempt,
    error: error instanceof Error ? error.name : typeof error,
    ...(error instanceof ApiError && { status: error.status }),
  });
}
