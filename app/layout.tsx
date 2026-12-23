import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ফ্রি 1-to-1 অডিও/ভিডিও কল",
  description:
    "একদম ফ্রি 1-to-1 অডিও ও ভিডিও কল — link শেয়ার করলেই অন্য জন যোগ দিতে পারবে, account লাগবে না।",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn">
      <body>{children}</body>
    </html>
  );
}
