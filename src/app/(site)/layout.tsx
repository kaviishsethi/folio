import { LandingFooter, LandingNav } from "@/components/landing/LandingChrome";

export default function SiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <LandingNav />
      {children}
      <LandingFooter />
    </>
  );
}
