import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "roister — Lead List Qualification",
  description: "AI-powered B2B lead list cleaning and ICP qualification pipeline",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
