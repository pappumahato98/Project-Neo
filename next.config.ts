import type { NextConfig } from "next";

const API_URL = process.env.NEXT_PUBLIC_API_URL

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  staticPageGenerationTimeout: 120,
  // Memory-optimized config for 4GB environments
  // Turbopack is used (default in Next.js 16) with cpus:1 to reduce memory
  // Compress responses (gzip/brotli) for faster transfers
  compress: true,
  // Externalize server-only packages so they don't get bundled on client
  serverExternalPackages: ['@prisma/client', '.prisma/client', 'bcryptjs', 'ioredis'],
  // Turbopack config (Next.js 16 default bundler)
  turbopack: {},
  // ─── API Proxy: Vercel (frontend) → Render (backend) ────────────
  // When NEXT_PUBLIC_API_URL is set (e.g. on Vercel), all /api/* requests
  // are proxied to the backend. Cookies, auth headers, and sessions work
  // transparently — no CORS needed.
  //
  // Setup on Vercel:
  //   NEXT_PUBLIC_API_URL = https://meridian-pms.onrender.com
  //
  // On Render (monolith), leave unset — API routes serve directly.
  async rewrites() {
    if (!API_URL) return []
    const base = API_URL.replace(/\/$/, '')
    return [
      {
        source: '/api/:path*',
        destination: `${base}/api/:path*`,
      },
    ]
  },
  allowedDevOrigins: [
    '*.space-z.ai',
    '127.0.0.1',
    'localhost',
  ],
  experimental: {
    // Optimize for memory-constrained environments (4GB RAM)
    cpus: 1,
    workerThreads: false,
  },
  // CDN-ready response headers for static assets
  async headers() {
    return [
      {
        source: '/_next/static/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
          {
            key: 'CDN-Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/favicon.ico',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, immutable',
          },
        ],
      },
      {
        source: '/fonts/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/images/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
    ]
  },
};

export default nextConfig;
