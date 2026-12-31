import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import AppShell from "@/components/AppShell";
import HydrationGuard from "@/components/HydrationGuard";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin", "cyrillic"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin", "cyrillic"],
});

export const metadata: Metadata = {
  title: "EduFlow · ШМТК-ийн ажлын хяналт",
  description: "Ажил хуваарилахын өмнө сул цагийг шалгаж, шийдвэрийг бүртгэн, үр дүн хүртэл хянана.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="mn" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable}`}>
      <body suppressHydrationWarning className="font-sans">
        <AppShell>{children}</AppShell>
        <HydrationGuard />
      </body>
    </html>
  );
}
