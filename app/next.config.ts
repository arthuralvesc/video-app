import { join } from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // npm workspaces: dependencies are hoisted to the repository root.
  turbopack: { root: join(import.meta.dirname, '..') },
};

export default nextConfig;
