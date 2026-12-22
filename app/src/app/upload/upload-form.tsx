'use client';

import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import { ApiError } from '@/lib/api';
import { PartError } from '@/lib/upload/put-part';
import { sendParts } from '@/lib/upload/send-parts';
import {
  completeUpload,
  startUpload,
  titleFromFileName,
} from '@/lib/upload/upload';

type View =
  | 'form'
  | 'starting'
  | 'rejected'
  | 'startFailed'
  | 'uploading'
  | 'interrupted'
  | 'complete';

type Stage = 'start' | 'send' | 'complete';

const buttonClass =
  'rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50';

/** Uploads one file at a time; the API makes every decision (ADR 0008). */
export function UploadForm() {
  const { getToken } = useAuth();
  const [view, setView] = useState<View>('form');
  const [file, setFile] = useState<File>();
  const [title, setTitle] = useState('');
  const [sentBytes, setSentBytes] = useState(0);
  const running = useRef<AbortController>(null);

  // Leaving the page only interrupts the upload.
  useEffect(() => () => running.current?.abort(), []);

  useEffect(() => {
    if (view !== 'uploading') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [view]);

  async function upload(file: File) {
    const { signal } = (running.current = new AbortController());
    const sending = { file, onProgress: setSentBytes, signal };
    let stage: Stage = 'start';
    let videoId: string | undefined;
    setView('starting');
    try {
      const target = await startUpload(file, title, getToken);
      videoId = target.videoId;
      stage = 'send';
      setView('uploading');
      await sendParts({ ...sending, upload: target });
      stage = 'complete';
      await completeUpload({ ...sending, videoId, getToken });
      setView('complete');
    } catch (error) {
      logFailure(stage, videoId, error);
      if (!signal.aborted) setView(viewAfter(stage, error));
    }
  }

  function chooseFile(chosen?: File) {
    setFile(chosen);
    if (chosen) setTitle(titleFromFileName(chosen.name));
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (file) void upload(file);
  }

  switch (view) {
    case 'uploading':
      return <Progress sent={sentBytes} total={file?.size ?? 0} />;
    case 'interrupted':
      return <Alert>The upload was interrupted.</Alert>;
    case 'complete':
      return (
        <>
          <p role="status">Upload complete</p>
          <Link href="/" className="text-blue-600 underline">
            Go to the library
          </Link>
        </>
      );
    default:
      return (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1">
            Video file
            <input
              type="file"
              accept="video/*,.mkv"
              onChange={(event) => chooseFile(event.target.files?.[0])}
            />
          </label>
          <label className="flex flex-col gap-1">
            Title
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="rounded border px-3 py-2"
            />
          </label>
          {view === 'rejected' && (
            <Alert>
              Choose a video file of at most 10 GB, with a title of 1 to 100
              characters.
            </Alert>
          )}
          {view === 'startFailed' && (
            <Alert>The upload could not start. Try again.</Alert>
          )}
          <button
            disabled={!file || !title.trim() || view === 'starting'}
            className={buttonClass}
          >
            Upload
          </button>
        </form>
      );
  }
}

/** What the user sees once a stage fails. */
function viewAfter(stage: Stage, error: unknown): View {
  if (stage !== 'start') return 'interrupted';
  return error instanceof ApiError && error.status === 400
    ? 'rejected'
    : 'startFailed';
}

/** Only the error's name and status: a message could quote private data
 * (US-6). */
function logFailure(
  stage: string,
  videoId: string | undefined,
  error: unknown,
) {
  const known = error instanceof ApiError || error instanceof PartError;
  console.error('Upload failed:', {
    videoId,
    stage,
    error: error instanceof Error ? error.name : typeof error,
    ...(known && { status: error.status }),
  });
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mb-4 text-red-600">
      {children}
    </p>
  );
}

/** Megabytes as well as the percentage: 1% of 10 GB can take 40 s (UP-8). */
function Progress({ sent, total }: { sent: number; total: number }) {
  const percent = total ? Math.floor((sent / total) * 100) : 0;
  return (
    <>
      <div
        role="progressbar"
        aria-label="Upload progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mb-2 h-2 rounded bg-gray-200"
      >
        <div
          className="h-2 rounded bg-blue-600"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p>{`${percent}% · ${megabytes(sent)} of ${megabytes(total)}`}</p>
    </>
  );
}

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
