import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import bf from "../../../data/baskets.json";
import { BRAND } from "@/lib/brand";
import { shortDate } from "@/lib/format";
import { BrandMark } from "./BrandMark";
import { SectionLinks } from "./SectionLinks";
import styles from "./landing.module.css";

function Logo() {
  return (
    <Link href="/" className={styles.brand} aria-label={`${BRAND.name} home`}>
      <BrandMark className={styles.brandMark} />
      {BRAND.name}
    </Link>
  );
}

export function LandingNav() {
  return (
    <header className={styles.nav}>
      <a className={styles.skip} href="#hero">Skip to content</a>
      <div className={styles.wrap}>
        <Logo />
        <SectionLinks />
        <Link href="/explore" className={styles.navCta}>Open app <ArrowUpRight size={17} aria-hidden /></Link>
      </div>
    </header>
  );
}

export function LandingFooter() {
  return (
    <footer className={styles.foot}>
      <div className={styles.wrap}>
        <Logo />
        <p>
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a>,{" "}
          <a href="https://defillama.com" target="_blank" rel="noreferrer">DefiLlama</a> and{" "}
          <a href="https://www.sec.gov/edgar/searchedgar/companysearch" target="_blank" rel="noreferrer">SEC EDGAR</a>
          {" "}as of {shortDate(bf.snapshot)}
        </p>
        <p>Backtests simulate past results. Future returns may differ.</p>
      </div>
    </footer>
  );
}
