import { PartError, putPart } from './put-part';

/** Waits before each retry of a failed part. */
const RETRY_DELAYS_MS = [1000, 2000, 4000];

/** What the API answers when an upload starts or resumes. */
export type Upload = {
  videoId: string;
  partSize: number;
  maxPartsInFlight: number;
  /** The parts to send, each with its presigned URL. */
  parts: { partNumber: number; url: string }[];
  /** Only on resume: the parts storage already has. */
  storedParts?: { partNumber: number; size: number }[];
};

export type SendPartsOptions = {
  file: File;
  upload: Omit<Upload, 'videoId'>;
  /** Called with the bytes of the whole file sent so far (UP-8). */
  onProgress: (sentBytes: number) => void;
  signal?: AbortSignal;
};

/** Sends the parts the API listed. Rejects, and aborts the other parts, once
 * one fails for good. */
export async function sendParts({
  file,
  upload: { partSize, maxPartsInFlight, parts, storedParts = [] },
  onProgress,
  signal: callerSignal,
}: SendPartsOptions): Promise<void> {
  const stop = new AbortController();
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, stop.signal])
    : stop.signal;

  const sent = new Map(storedParts.map((p) => [p.partNumber, p.size]));
  const report = () =>
    onProgress([...sent.values()].reduce((total, size) => total + size, 0));
  const setSent = (partNumber: number, bytes: number) => {
    if (sent.get(partNumber) === bytes) return;
    sent.set(partNumber, bytes);
    report();
  };

  const queue = [...parts];
  const sendQueued = async () => {
    for (let part = queue.shift(); part; part = queue.shift()) {
      const { partNumber, url } = part;
      const blob = file.slice(
        (partNumber - 1) * partSize,
        partNumber * partSize,
      );
      await withRetries(partNumber, signal, async () => {
        try {
          await putPart(url, blob, {
            onProgress: (bytes) => setSent(partNumber, bytes),
            signal,
          });
        } catch (error) {
          if (!signal.aborted) setSent(partNumber, 0);
          throw error;
        }
      });
      setSent(partNumber, blob.size);
    }
  };

  report();
  try {
    await Promise.all(Array.from({ length: maxPartsInFlight }, sendQueued));
  } catch (error) {
    stop.abort();
    throw error;
  }
}

/** A 4xx, such as an expired URL, would fail again, so it isn't retried. Each
 * retry is logged without the URL, which is signed, or the file name (US-6). */
async function withRetries(
  partNumber: number,
  signal: AbortSignal,
  send: () => Promise<void>,
) {
  for (const [i, delay] of RETRY_DELAYS_MS.entries()) {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof PartError)) throw error;
      if (error.status >= 400 && error.status < 500) throw error;
      const { status } = error;
      console.warn('Retrying a part:', { partNumber, status, attempt: i + 1 });
    }
    await wait(delay, signal);
  }
  return send();
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort);
  });
}
