import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Toaster } from "sonner";
import { Providers } from "@/components/providers";
import { VirtualKeyboardDetector } from "@/components/virtual-keyboard-detector";
import "./globals.css";

const inter = localFont({
  variable: "--font-inter",
  src: [
    { path: "../fonts/Inter-Light.woff2", weight: "300", style: "normal" },
    { path: "../fonts/Inter-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/Inter-Medium.woff2", weight: "500", style: "normal" },
    { path: "../fonts/Inter-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "../fonts/Inter-Bold.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
});

// ── LuxeStay type system ──
// Inter (300–700) carries body copy and high-density ERP data. Playfair
// Display adds the editorial luxury serif voice for h1–h3 (globals.css base
// layer wires the heading rule). Noto Sans Devanagari covers Nepali text
// (customer names, BS dates, VAT/CBMS strings) instead of a raw system
// fallback — Inter has no Devanagari glyphs, so every ०-९ string otherwise
// fell through to whatever the OS offered. All fonts are self-hosted woff2
// (no runtime Google Fonts dependency).
const playfair = localFont({
  variable: "--font-playfair",
  src: [
    { path: "../fonts/PlayfairDisplay-Medium.woff2", weight: "500", style: "normal" },
    { path: "../fonts/PlayfairDisplay-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "../fonts/PlayfairDisplay-Bold.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
});

const devanagari = localFont({
  variable: "--font-devanagari",
  src: [
    { path: "../fonts/NotoSansDevanagari-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/NotoSansDevanagari-Medium.woff2", weight: "500", style: "normal" },
    { path: "../fonts/NotoSansDevanagari-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "../fonts/NotoSansDevanagari-Bold.woff2", weight: "700", style: "normal" },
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
      {/* The font variables cascade to every element; globals.css @layer base
          applies the Inter body stack (with Devanagari fallback) — no inline
          style needed anymore. */}
      <body
        className={`${inter.variable} ${playfair.variable} ${devanagari.variable} antialiased bg-background text-foreground`}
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
        {/* POS-first toast placement — top-right keeps action feedback
            (order sent, ticket opened, guest filled, …) clear of the header
            order-type pills and the Order Details toolbar, and never covers
            the payment sheet footer or the mobile order bar.
            4s default — POS toasts were vanishing too fast to read (user
            report: "only 1 second"); the key punch confirmations in the
            terminal carry their own longer 5s duration. */}
        <Toaster position="top-right" duration={4000} />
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