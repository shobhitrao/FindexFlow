import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FindexFlow - AI Knowledge Workspace",
  description:
    "Your AI-powered knowledge workspace for searching, understanding, and exploring your documents.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
