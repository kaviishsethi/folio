import { Suspense } from "react";
import { Footer } from "@/components/Footer";
import { GlobalSearch } from "@/components/GlobalSearch";
import { TopBar } from "@/components/TopBar";

export default function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <TopBar />
      <Suspense fallback={null}>
        <GlobalSearch />
      </Suspense>
      <div className="app-main">{children}</div>
      <Footer />
    </>
  );
}
