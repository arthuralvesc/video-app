import { SignUp } from '@clerk/nextjs';

export default function SignUpPage() {
  return (
    <main className="flex justify-center p-8">
      <SignUp />
    </main>
  );
}
