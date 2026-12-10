import Link from "next/link";
import bf from "../../../data/baskets.json";
import { BRAND } from "@/lib/brand";
import { shortDate } from "@/lib/format";
import { BrandMark } from "./BrandMark";
import styles from "./landing.module.css";

/** The landing page's own header: section links and one way into the app. */
export function LandingNav() {
  return (
    <header className={styles.nav}>
      <div className={styles.navIn}>
        <Link href="/" className={styles.brand} aria-label={`${BRAND.name} home`}>
          <BrandMark className={styles.brandMark} />
          {BRAND.name}
        </Link>
        <nav className={styles.navLinks} aria-label="Sections">
          <a href="#how-it-works" className={styles.navLink}>How it works</a>
          <a href="#backtest" className={styles.navLink}>Performance</a>
          <a href="#custody" className={styles.navLink}>Your wallet</a>
        </nav>
        <Link href="/explore" className={styles.navCta}>Open app</Link>
      </div>
    </header>
  );
}

/** The one place the landing page states its data source and the backtest caveat in full. */
export function LandingFooter() {
  return (
    <footer className={styles.foot}>
      <div className={styles.footIn}>
        <span>
          {BRAND.name} · <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a>,{" "}
          <a href="https://defillama.com" target="_blank" rel="noreferrer">DefiLlama</a> and{" "}
          <a href="https://www.sec.gov/edgar/searchedgar/companysearch" target="_blank" rel="noreferrer">SEC EDGAR</a> as of {shortDate(bf.snapshot)}
        </span>
        <span>Backtests are simulations after swap costs, not promises.</span>
      </div>
    </footer>
  );
}
