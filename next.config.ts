import type { NextConfig } from "next";

const API_URL = process.env.NEXT_PUBLIC_API_URL

const isVercel = !!process.env.VERCEL

// Dev chunks are served under /_next/static/ with mutable content — a
// long-lived immutable header there makes browsers reuse STALE chunks
// after every edit (Next.js warns: "can break development behavior").
// Only apply CDN-ready caching in production builds.
const isProd = process.env.NODE_ENV === 'production'

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // Hide the dev-tools indicator ("N" portal) — it floats over the
  // bottom-left corner and covers dialog action buttons in preview.
  devIndicators: false,
  // Vercel builds have a max duration; 120s is fine for Pro tier.
  // For Hobby tier (60s), this will be capped automatically by Vercel.
  staticPageGenerationTimeout: isVercel ? 60 : 120,
  // Memory-optimized config for 4GB environments
  // Turbopack is used (default in Next.js 16) with cpus:1 to reduce memory
  // Compress responses (gzip/brotli) for faster transfers
  compress: true,
  // Externalize server-only packages so they don't get bundled on client
  serverExternalPackages: ['@prisma/client', '.prisma/client', 'bcryptjs', 'ioredis', 'fs', 'path', 'crypto'],
  // Turbopack config (Next.js 16 default bundler)
  turbopack: {},
  // Webpack fallback config (used with --webpack flag or next build)
  webpack: (config, { isServer }) => {
    config.resolve = config.resolve || {}
    config.resolve.fallback = config.resolve.fallback || {}
    if (!isServer) {
      // Prevent server-only Node.js modules from being bundled on the client
      config.resolve.alias = {
        ...config.resolve.alias,
        ioredis: false,
      }
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        crypto: false,
        net: false,
        tls: false,
        dns: false,
      }
      config.optimization = {
        ...config.optimization,
        splitChunks: {
          ...((config.optimization as Record<string, unknown>)?.splitChunks as Record<string, unknown>),
          minSize: 20000,
          maxAsyncRequests: 12,
          maxInitialRequests: 4,
        },
      }
    }
    return config
  },
  // ─── API Proxy: Vercel (frontend) → Render (backend) ────────────
  // When NEXT_PUBLIC_API_URL is set (e.g. on Vercel), all /api/* requests
  // are proxied to the backend. Cookies, auth headers, and sessions work
  // transparently — no CORS needed.
  //
  // Setup on Vercel:
  //   NEXT_PUBLIC_API_URL = https://meridian-pms.onrender.com
  //
  // On Render (monolith), leave unset — API routes serve directly.
  //
  // ─── SPA deep-link fallback ────────────────────────────────────
  // The app shell lives at "/" and switches modules client-side; the
  // useUrlPathSync hook gives every module view its own path
  // (/front-desk/reports, /pos/terminal…). These rewrites are afterFiles
  // (default phase) — they only apply to paths that match NO filesystem
  // route (pages, /api/*, statics), so the deep links serve the "/" shell
  // instead of 404ing.
  async rewrites() {
    const spaFallback = [
      {
        source: '/((?!api/).*)',
        destination: '/',
      },
    ]
    if (!API_URL) return spaFallback
    const base = API_URL.replace(/\/$/, '')
    return [
      {
        source: '/api/:path*',
        destination: `${base}/api/:path*`,
      },
      ...spaFallback,
    ]
  },
  allowedDevOrigins: [
    '*.space-z.ai',
    '127.0.0.1',
    'localhost',
    '21.0.14.247',
  ],
  experimental: {
    // Optimize for memory-constrained environments (4GB RAM)
    // Only apply cpus/workerThreads limits on non-Vercel (Vercel manages its own resources)
    ...(isVercel ? {} : { cpus: 1, workerThreads: false }),
  },
  // CDN-ready response headers for static assets (production only — see isProd)
  async headers() {
    if (!isProd) return []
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
