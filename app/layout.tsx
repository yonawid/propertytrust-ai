import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PropertyTrust AI",
  description: "Turn messy property data into information you can trust.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
