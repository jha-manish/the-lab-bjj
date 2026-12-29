import type { NextConfig } from 'next'
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants'
import { setupDevPlatform } from '@cloudflare/next-on-pages/next-dev'

const nextConfig: NextConfig = {
  images: {
    // Cloudflare Pages serves images statically — disable Next.js image optimisation
    unoptimized: true,
    remotePatterns: [
      { protocol: 'https', hostname: '**.squarecdn.com' },
      { protocol: 'https', hostname: '**.squareup.com' },
      { protocol: 'https', hostname: '**.amazonaws.com' },
      { protocol: 'https', hostname: 'i.ytimg.com' },
    ],
  },

  // /pricing and /programs were retired in favour of /memberships. Redirect
  // rather than 404 so old backlinks and any indexed Google results still land.
  async redirects() {
    return [
      { source: '/pricing', destination: '/memberships', permanent: true },
      { source: '/programs', destination: '/memberships', permanent: true },
    ]
  },
}

// `next dev` gets the Cloudflare bindings from wrangler.toml, so the D1
// database "DB" is a local SQLite copy under .wrangler/state.
export default async function config(phase: string): Promise<NextConfig> {
  if (phase === PHASE_DEVELOPMENT_SERVER) await setupDevPlatform()
  return nextConfig
}
