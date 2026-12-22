import { UploadFromAddress } from './upload-form';

export default async function UploadPage({
  searchParams,
}: {
  searchParams: Promise<{ video?: string | string[] }>;
}) {
  // A repeated `video` becomes one invalid ID, which is not found.
  const videoId = (await searchParams).video?.toString();
  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="mb-6 text-2xl font-semibold">Upload video</h1>
      <UploadFromAddress key={videoId} videoId={videoId} />
    </main>
  );
}
