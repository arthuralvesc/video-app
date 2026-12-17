// Clerk's own pages; createRouteMatcher is deprecated in @clerk/nextjs 7.
const publicPath = /^\/sign-(in|up)(\/|$)/;

/** Whether a page is open to signed-out visitors: only Clerk's own pages. */
export function isPublicPath(pathname: string): boolean {
  return publicPath.test(pathname);
}
