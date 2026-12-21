import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Providers } from "@/components/providers";
import { SmartToaster } from "@/components/smart-toaster";
import { VirtualKeyboardDetector } from "@/components/virtual-keyboard-detector";
import "./globals.css";

const inter = localFont({
  variable: "--font-inter",
  src: [
    { path: "../fonts/Inter-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/Inter-Medium.woff2", weight: "500", style: "normal" },
    { path: "../fonts/Inter-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "../fonts/Inter-Bold.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: "cover",
  // Resize the layout viewport when the on-screen keyboard opens (Chromium).
  // Combined with min-h-dvh on auth screens, this keeps the login form and
  // submit button visible above the keyboard instead of trapped below it.
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  title: "Fixoria — Hotel Management System",
  description: "Cloud-native, multi-tenant SaaS ERP for hotel operations management",
  icons: {
    icon: "/logo.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Zero-hop Supabase Realtime config: injected server-side so the client
            can initialize WebSocket immediately without an /api/config/realtime round-trip.
            This saves ~100-200ms on every realtime initialization. */}
        {process.env.NEXT_PUBLIC_SUPABASE_URL && (
          <meta name="supabase-url" content={process.env.NEXT_PUBLIC_SUPABASE_URL} />
        )}
        {process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY && (
          <meta name="supabase-anon-key" content={process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY} />
        )}
        {/* Inline script to apply dark mode BEFORE React hydration to prevent flash.
            This runs synchronously before any paint, reading from localStorage. */}
        <script dangerouslySetInnerHTML={{ __html: `
          try {
            var theme = localStorage.getItem('fixoria-theme');
            if (theme === 'dark' || (!theme && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
              document.documentElement.classList.add('dark');
            }
          } catch (e) {}
        ` }} />
      </head>
      <body
        className={`${inter.variable} antialiased bg-background text-foreground`}
        style={{ fontFamily: "'Inter', sans-serif" }}
      >
        <Providers>
          {/* Mobile/tablet on-screen keyboard sentinel — marks <html
              data-kb-open> while typing so every dialog footer leaves the
              pinned frame and rides at the end of the scroll flow
              ("hide footer while typing, scroll to reach it" — see the
              keyboard-mode rules in globals.css). Desktops are untouched. */}
          <VirtualKeyboardDetector />
          {children}
        </Providers>
        {/* Smart toast placement — admin-configurable in Admin Panel →
            Display → Toast Notifications. Defaults (user request):
            mobile/tablet = top-right (clear of the header order pills and
            the mobile order bar), desktop = top-center. The timer and the
            on-screen stack limit are configured there too. */}
        <SmartToaster />
        {/* Stale-bundle auto-recovery (pre-hydration layer).
            Catches chunk/dynamic-import failures that happen before React mounts.
            Shares the 'meridian-stale-reload' session guard with the
            StaleBundleRecovery component (post-hydration layer) so the two
            layers never double-reload. Covers ALL chunk error variants,
            including Next.js/Turbopack's "Failed to fetch dynamically
            imported module" which older webpack-style matchers missed. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                var GUARD = 'meridian-stale-reload';
                var lastReloadTime = parseInt(sessionStorage.getItem(GUARD + '-time') || '0', 10);
                var now = Date.now();
                if (lastReloadTime && (now - lastReloadTime) < 10000) return;

                function isChunkError(msg) {
                  if (!msg) return false;
                  return msg.indexOf('Failed to fetch dynamically imported module') !== -1 ||
                         msg.indexOf('Importing a module script failed') !== -1 ||
                         msg.indexOf('ChunkLoadError') !== -1 ||
                         msg.indexOf('Loading chunk') !== -1 ||
                         msg.indexOf('error loading chunk') !== -1;
                }

                function safeReload() {
                  try {
                    if (sessionStorage.getItem(GUARD) === '1') return;
                    sessionStorage.setItem(GUARD, '1');
                    sessionStorage.setItem(GUARD + '-time', String(Date.now()));
                  } catch (e) {}
                  window.location.reload();
                }

                window.addEventListener('error', function(e) {
                  var msg = e.message || '';
                  if (!msg && e.target && e.target.tagName === 'SCRIPT' && e.target.src) {
                    msg = 'Failed to fetch dynamically imported module: ' + e.target.src;
                  }
                  if (isChunkError(msg)) {
                    e.preventDefault();
                    console.warn('[stale-bundle] Auto-recovering…');
                    safeReload();
                  }
                }, true);

                window.addEventListener('unhandledrejection', function(e) {
                  var msg = e.reason && (e.reason.message || String(e.reason));
                  if (isChunkError(msg) && msg.indexOf('socket.io') === -1) {
                    e.preventDefault();
                    console.warn('[stale-bundle] Auto-recovering…');
                    safeReload();
                  }
                });
              })();
            `,
          }}
        />
      </body>
    </html>
  );
}