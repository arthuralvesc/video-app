import { UploadForm } from './upload-form';

export default function UploadPage() {
  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="mb-6 text-2xl font-semibold">Upload video</h1>
      <UploadForm />
    </main>
  );
}
