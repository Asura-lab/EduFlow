import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "EduFlow · ШМТК-ийн ажлын хяналт",
  description: "Ажил хуваарилахын өмнө сул цагийг шалгаж, шийдвэрийг бүртгэн, үр дүн хүртэл хянана.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="mn">
      <body>{children}</body>
    </html>
  );
}
