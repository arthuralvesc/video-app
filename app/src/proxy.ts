import { clerkMiddleware } from '@clerk/nextjs/server';
import { settings } from './lib/settings';

// Clerk's own pages; createRouteMatcher is deprecated in @clerk/nextjs 7.
const publicPath = /^\/sign-(in|up)(\/|$)/;

// Every page needs a signed-in user except Clerk's own. This only hides pages:
// the API makes every permission decision (ADR 0008).
export default clerkMiddleware(
  async (auth, request) => {
    if (!publicPath.test(request.nextUrl.pathname)) await auth.protect();
  },
  {
    publishableKey: settings.clerkPublishableKey,
    signInUrl: '/sign-in',
    signUpUrl: '/sign-up',
  },
);

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
};
