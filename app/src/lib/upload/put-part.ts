/** A part with no progress for this long has failed. */
const STALL_MS = 60_000;

/** A part that didn't reach storage. Status 0 means a network failure or a
 * stall. It never carries the URL, which is signed. */
export class PartError extends Error {
  constructor(readonly status: number) {
    super(`Part upload failed with status ${status}`);
    this.name = 'PartError';
  }
}

export type PutPartOptions = {
  /** Called with the bytes of this part sent so far. */
  onProgress: (sentBytes: number) => void;
  signal?: AbortSignal;
};

/** Sends one part straight to storage (ADR 0002). It uses `XMLHttpRequest`
 * because `fetch` doesn't report upload progress (UP-8). */
export function putPart(
  url: string,
  blob: Blob,
  { onProgress, signal }: PutPartOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    let stall = setTimeout(abort, STALL_MS);

    xhr.upload.onprogress = ({ loaded }) => {
      clearTimeout(stall);
      stall = setTimeout(abort, STALL_MS);
      onProgress(loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new PartError(xhr.status));
    };
    xhr.onerror = () => reject(new PartError(0));
    xhr.onabort = () =>
      reject(signal?.aborted ? (signal.reason as Error) : new PartError(0));
    xhr.onloadend = () => {
      clearTimeout(stall);
      signal?.removeEventListener('abort', abort);
    };

    signal?.addEventListener('abort', abort);
    xhr.open('PUT', url);
    xhr.send(blob);
  });
}
