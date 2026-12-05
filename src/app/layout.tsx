import type { Metadata } from "next";
import "./globals.css";
import { Header } from "@/components/Header";

export const metadata: Metadata = {
  title: "Finder — research with receipts",
  description: "A security-first research assistant: transparent rankings, cited sources, and tamper-evident receipts.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">
        <Header />
        <main className="mx-auto w-full max-w-[1400px] px-4 pb-24 pt-6 sm:px-6">{children}</main>
        <footer className="border-t border-ink-800/80 py-6 text-center text-xs text-ink-500">
          Finder treats every retrieved page as untrusted data. Trust scores are heuristics, not truth.{" "}
          <a className="text-mute underline decoration-ink-600 underline-offset-2 hover:text-acid" href="/security">
            Security posture
          </a>
        </footer>
      </body>
    </html>
  );
}
