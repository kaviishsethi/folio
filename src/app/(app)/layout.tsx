import { Suspense } from "react";
import { Toaster } from "sonner";
import { Providers } from "@/components/Wallet";
import { Footer } from "@/components/Footer";
import { GlobalSearch } from "@/components/GlobalSearch";
import { TopBar } from "@/components/TopBar";

export default function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <Providers>
      <TopBar />
      <Suspense fallback={null}>
        <GlobalSearch />
      </Suspense>
      <main className="app-main">
        <Suspense
          fallback={
            <p className="wrap lbl" role="status">
              Loading baskets…
            </p>
          }
        >
          {children}
        </Suspense>
      </main>
      <Footer />
      <Toaster position="bottom-right" richColors />
    </Providers>
  );
}
