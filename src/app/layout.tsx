import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";
import { Toaster } from "sonner";
import { Footer } from "@/components/Footer";
import { GlobalSearch } from "@/components/GlobalSearch";
import { TopBar } from "@/components/TopBar";
import { Providers } from "@/components/Wallet";
import { BRAND } from "@/lib/brand";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-geist" });
const mono = Geist_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  title: BRAND.title,
  description: BRAND.tagline,
};
export const viewport: Viewport = { themeColor: "#FAFAFA", colorScheme: "light", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Providers>
          <TopBar />
          <Suspense fallback={null}>
            <GlobalSearch />
          </Suspense>
          <div className="app-main">{children}</div>
          <Footer />
        </Providers>
        <Toaster position="bottom-right" richColors />
      </body>
    </html>
  );
}
