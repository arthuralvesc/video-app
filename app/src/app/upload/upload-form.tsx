'use client';

import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from 'react';
import { ApiError, apiFetch } from '@/lib/api';
import { PartError } from '@/lib/upload/put-part';
import { sendParts } from '@/lib/upload/send-parts';
import {
  completeUpload,
  resumeUpload,
  startUpload,
  titleFromFileName,
} from '@/lib/upload/upload';

type View =
  | 'loading'
  | 'choose'
  | 'wrongFile'
  | 'form'
  | 'starting'
  | 'rejected'
  | 'startFailed'
  | 'uploading'
  | 'interrupted'
  | 'complete'
  | 'tooLarge'
  | 'expired'
  | 'finished'
  | 'notFound'
  | 'loadFailed';

type Stage = 'open' | 'start' | 'resume' | 'send' | 'complete';

/** The part of `GET /videos/:id` this page needs. */
type Video = {
  title: string;
  sizeBytes: number;
  state: string;
  isOwner: boolean;
};

/** The ID comes from the address, and one such as `..` would reach another API
 * route. */
const idFormat = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

const leaveQuestion =
  'Leave this page? The upload will stop. You can resume it from the library within 7 days.';

const buttonClass =
  'rounded bg-blue-600 px-4 py-2 text-white disabled:opacity-50';

/** The upload page for the video in the address. Going Back or Forward to an
 * upload started here, Next renders /upload as it first was, without the ID.
 * So without an ID, the address is read, but only on mount: following it would
 * remount the form, and abort the upload, when the form itself adds the ID. A
 * layout effect runs after hydration and after Next updates the address, but
 * before painting. */
export function UploadFromAddress({ videoId }: { videoId?: string }) {
  const [id, setId] = useState(videoId);
  const [uploading, setUploading] = useState(false);
  useLayoutEffect(() => {
    if (videoId !== undefined) return;
    const params = new URLSearchParams(window.location.search);
    // Like the page, turns a repeated `video` into one invalid ID.
    if (params.has('video')) setId(params.getAll('video').toString());
  }, [videoId]);
  return (
    <>
      <Link
        href="/"
        className="text-blue-600 underline"
        // `beforeunload` doesn't fire for links inside the app.
        onNavigate={(event) => {
          if (uploading && !window.confirm(leaveQuestion))
            event.preventDefault();
        }}
      >
        Back to library
      </Link>
      <h1 className="mt-4 mb-6 text-2xl font-semibold">Upload video</h1>
      <UploadForm key={id} videoId={id} onUploading={setUploading} />
    </>
  );
}

/** Uploads one file at a time; the API makes every decision (ADR 0008). */
function UploadForm({
  videoId,
  onUploading,
}: {
  videoId?: string;
  /** Told when leaving starts or stops interrupting an upload. */
  onUploading: (uploading: boolean) => void;
}) {
  const { getToken } = useAuth();
  const [view, setView] = useState<View>(() => {
    if (videoId === undefined) return 'form';
    return idFormat.test(videoId) ? 'loading' : 'notFound';
  });
  const [id, setId] = useState(videoId);
  const [video, setVideo] = useState<Video>();
  const [file, setFile] = useState<File>();
  const [title, setTitle] = useState('');
  const [sentBytes, setSentBytes] = useState(0);
  /** Only completing is left, so Resume must not ask for the parts again. */
  const [allSent, setAllSent] = useState(false);
  const running = useRef<AbortController>(null);
  /** For the logs: 1, plus one for each press of Resume. */
  const attempt = useRef(1);

  // Leaving the page only interrupts the upload.
  useEffect(() => () => running.current?.abort(), []);

  useEffect(() => {
    if (!videoId || !idFormat.test(videoId)) return;
    let active = true;
    apiFetch<Video>(`/videos/${videoId}`, getToken)
      .then((found) => {
        if (!active) return;
        setVideo(found);
        if (!found.isOwner) setView('notFound');
        else setView(found.state === 'PENDING_UPLOAD' ? 'choose' : 'finished');
      })
      .catch((error: unknown) => {
        logFailure('open', videoId, error);
        if (active) setView(viewAfter('open', error));
      });
    return () => {
      active = false;
    };
  }, [videoId, getToken]);

  // A layout effect, so the question is off before the outcome is painted.
  useLayoutEffect(() => {
    if (view !== 'uploading') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    onUploading(true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      onUploading(false);
    };
  }, [view, onUploading]);

  /** Starts an upload, or resumes the one with this ID, and completes it. */
  async function upload(file: File, id?: string) {
    const { signal } = (running.current = new AbortController());
    const sending = { file, onProgress: setSentBytes, signal };
    let stage: Stage = id ? 'resume' : 'start';
    setView(id ? 'uploading' : 'starting');
    try {
      if (!id || !allSent) {
        const target = id
          ? await resumeUpload(id, getToken)
          : await startUpload(file, title, getToken);
        signal.throwIfAborted();
        id = target.videoId;
        setId(id);
        // A reload then offers to resume.
        window.history.replaceState(null, '', `/upload?video=${id}`);
        stage = 'send';
        setView('uploading');
        await sendParts({ ...sending, upload: target });
      }
      stage = 'complete';
      await completeUpload({ ...sending, videoId: id, getToken });
      setView('complete');
    } catch (error) {
      logFailure(stage, id, error, attempt.current);
      if (signal.aborted) return;
      // After a 409, only resuming tells whether the upload has expired.
      setAllSent(stage === 'complete' && statusOf(error) !== 409);
      setView(viewAfter(stage, error));
    }
  }

  function chooseFile(chosen?: File) {
    setFile(chosen);
    if (chosen) setTitle(titleFromFileName(chosen.name));
  }

  function chooseSameFile(chosen?: File) {
    if (!chosen) return;
    setFile(chosen);
    if (chosen.size === video?.sizeBytes) void upload(chosen, id);
    else setView('wrongFile');
  }

  function resume() {
    attempt.current += 1;
    if (file) void upload(file, id);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (file) void upload(file);
  }

  switch (view) {
    case 'loading':
      return <p className="text-gray-500">Loading…</p>;
    case 'choose':
    case 'wrongFile':
      return (
        <>
          <p className="font-semibold">{video?.title}</p>
          <p className="mb-4">{megabytes(video?.sizeBytes ?? 0)}</p>
          {view === 'wrongFile' && <Alert>This isn&apos;t the same file</Alert>}
          <FileInput
            label="Choose the same file to continue"
            onChoose={chooseSameFile}
          />
        </>
      );
    case 'uploading':
      return <Progress sent={sentBytes} total={file?.size ?? 0} />;
    case 'interrupted':
      return (
        <>
          <Alert>The upload was interrupted.</Alert>
          <button type="button" className={buttonClass} onClick={resume}>
            Resume
          </button>
        </>
      );
    case 'complete':
      return <p role="status">Upload complete</p>;
    case 'tooLarge':
      return <Alert>The file is larger than 10 GB</Alert>;
    case 'expired':
      return (
        <Alert>
          This upload has expired.{' '}
          {/* Not a Link: the router may still hold /upload, and would then keep
              this component and its state. */}
          <a href="/upload" className="underline">
            Start again.
          </a>
        </Alert>
      );
    case 'finished':
      return <Alert>This upload is already finished</Alert>;
    case 'notFound':
      return <Alert>Upload not found</Alert>;
    case 'loadFailed':
      return (
        <Alert>
          Could not load this upload. Refresh the page to try again.
        </Alert>
      );
    default:
      return (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <FileInput
            label="Video file"
            onChoose={chooseFile}
            disabled={view === 'starting'}
          />
          <label className="flex flex-col gap-1">
            Title
            <input
              value={title}
              disabled={view === 'starting'}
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

const statusOf = (error: unknown) =>
  error instanceof ApiError ? error.status : undefined;

/** What the user sees once a stage fails. */
function viewAfter(stage: Stage, error: unknown): View {
  const status = statusOf(error);
  if (stage === 'start') return status === 400 ? 'rejected' : 'startFailed';
  if (status === 404) return 'notFound';
  if (stage === 'open') return 'loadFailed';
  if (stage === 'resume' && status === 409) return 'expired';
  if (stage === 'complete' && status === 400) return 'tooLarge';
  return 'interrupted';
}

/** Only the error's name and status: a message could quote private data
 * (US-6). */
function logFailure(
  stage: string,
  videoId: string | undefined,
  error: unknown,
  attempt = 1,
) {
  const known = error instanceof ApiError || error instanceof PartError;
  console.error('Upload failed:', {
    videoId,
    stage,
    attempt,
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

function FileInput({
  label,
  onChoose,
  disabled,
}: {
  label: string;
  onChoose: (file?: File) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      {label}
      <input
        type="file"
        accept="video/*,.mkv"
        disabled={disabled}
        onChange={(event) => onChoose(event.target.files?.[0])}
      />
    </label>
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
