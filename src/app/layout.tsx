import type { Metadata } from "next";
import {
  ColorSchemeScript,
  MantineProvider,
  mantineHtmlProps,
} from "@mantine/core";
import "./globals.css";

import { theme } from "@/theme";

export const metadata: Metadata = {
  metadataBase: new URL("https://beatflight.austindurham.info"),
  title: "Beat Flight — Fly the Music",
  description:
    "Load a song, follow the beat path, and fly through four music-reactive worlds in this one-button browser rhythm game.",
  applicationName: "Beat Flight",
  keywords: [
    "Beat Flight",
    "rhythm game",
    "browser game",
    "music game",
    "one-button game",
  ],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "/",
    siteName: "Beat Flight",
    title: "Beat Flight — Fly the Music",
    description:
      "Load a song, follow the beat path, and fly through four music-reactive worlds.",
    images: [
      {
        url: "/beat-flight-social-card.png",
        width: 1200,
        height: 630,
        alt: "Beat Flight spacecraft flying through a neon music-driven course",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Beat Flight — Fly the Music",
    description:
      "Load a song, follow the beat path, and fly through four music-reactive worlds.",
    images: [
      {
        url: "/beat-flight-social-card.png",
        alt: "Beat Flight spacecraft flying through a neon music-driven course",
      },
    ],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" {...mantineHtmlProps}>
      <head>
        <ColorSchemeScript defaultColorScheme="light" />
      </head>
      <body>
        <MantineProvider theme={theme} defaultColorScheme="light">
          {children}
        </MantineProvider>
      </body>
    </html>
  );
}
