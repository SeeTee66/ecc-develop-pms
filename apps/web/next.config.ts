import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The contracts package is type-only for the UI, but transpiling it keeps
  // any future runtime schema import working without a build step.
  transpilePackages: ['@resmart/contracts']
};

export default nextConfig;
