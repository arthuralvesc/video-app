import { ClerkProvider, UserButton } from '@clerk/nextjs';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { settings } from '@/lib/settings';
import './globals.css';

export const metadata: Metadata = { title: 'Videos' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <ClerkProvider
      publishableKey={settings.clerkPublishableKey}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
    >
      <html lang="en">
        <body className="min-h-screen bg-white text-gray-900">
          <header className="flex items-center justify-between border-b px-8 py-4">
            <span className="font-semibold">Videos</span>
            <UserButton />
          </header>
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}
