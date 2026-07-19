import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://lifepilot-care-dashboard.ijbhxhu.chatgpt.site"),
  title: "守護 AI 平台｜LifePilot Care",
  description: "為家人設計的大字照護平台，整合攝影機、AI 疑似跌倒判斷與 LINE 即時提醒。",
  openGraph: {
    title: "守護 AI 平台｜LifePilot Care",
    description: "家人的平安，一眼就知道。攝影機、AI 與 LINE 持續守護。",
    type: "website",
    locale: "zh_TW",
    images: [{ url: "/og.png", width: 1792, height: 1024, alt: "守護 AI 平台連線狀態" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "守護 AI 平台｜LifePilot Care",
    description: "家人的平安，一眼就知道。",
    images: ["/og.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
