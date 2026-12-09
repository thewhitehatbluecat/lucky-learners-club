import type { Metadata, Viewport } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4fbf6" },
    { media: "(prefers-color-scheme: dark)", color: "#121417" },
  ],
};

export const metadata: Metadata = {
  title: "Local Learners Club — Local AI Notebook Studio",
  description:
    "Focused notebook studio & follow-along PDF reader for Desktop files, PDFs, YouTube transcripts, Markdown notes, active-recall quizzes, and 100% local AI models.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Local Learners Club",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/brand/app-icon.png?v=5", type: "image/png" },
      { url: "/icon.svg?v=5", type: "image/svg+xml" },
    ],
    apple: "/brand/app-icon.png?v=5",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" data-theme="light">
      <body>{children}</body>
    </html>
  );
}
