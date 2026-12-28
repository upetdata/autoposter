import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AutoPoster FB",
  description: "Facebook Page Autoposter untuk UMKM",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
