import { ApiError, apiFetch, type GetToken } from '../api';
import { sendParts, type SendPartsOptions, type Upload } from './send-parts';

export type CompletedUpload = {
  videoId: string;
  state: 'UPLOADED';
  sizeBytes: number;
};

/** Creates the video; the API checks the type, size and title (UP-1). */
export function startUpload(
  file: File,
  title: string,
  getToken: GetToken,
): Promise<Upload> {
  return apiFetch('/videos', getToken, {
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        sizeBytes: file.size,
        contentType: file.type,
      }),
    },
  });
}

/** The parts already stored, and fresh URLs for the missing ones (UP-5). */
export function resumeUpload(
  videoId: string,
  getToken: GetToken,
): Promise<Upload> {
  return apiFetch(`/videos/${encodeURIComponent(videoId)}/upload`, getToken);
}

/** Completes the upload once every part is sent. On a 409, sends whatever
 * storage is missing and tries once more. */
export async function completeUpload({
  videoId,
  getToken,
  ...sending
}: Omit<SendPartsOptions, 'upload'> & {
  videoId: string;
  getToken: GetToken;
}): Promise<CompletedUpload> {
  const complete = () =>
    apiFetch<CompletedUpload>(
      `/videos/${encodeURIComponent(videoId)}/complete`,
      getToken,
      { init: { method: 'POST' } },
    );
  try {
    return await complete();
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 409)) throw error;
    console.warn('Resuming an incomplete upload:', {
      videoId,
      stage: 'upload',
      attempt: 1,
    });
  }
  await sendParts({
    ...sending,
    upload: await resumeUpload(videoId, getToken),
  });
  return complete();
}

/** A title to start from: no extension, at most 100 characters (AC-5). */
export function titleFromFileName(name: string): string {
  return name
    .replace(/\.[^.\s]+$/, '')
    .trim()
    .slice(0, 100)
    .replace(/[\uD800-\uDBFF]$/, ''); // half an emoji, left by the cut
}
