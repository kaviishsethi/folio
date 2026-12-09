import Link from "next/link";

export function Footer() {
  return (
    <footer className="footer">
      <div className="footer-in">
        <p>Non-custodial · 0% fee · Jupiter</p>
        <nav className="footer-links" aria-label="Sources and methodology">
          <span>
            <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">
              CoinGecko
            </a>
            ,{" "}
            <a href="https://defillama.com" target="_blank" rel="noreferrer">
              DefiLlama
            </a>
          </span>
          <Link href="/proof">Methodology ↗</Link>
        </nav>
      </div>
    </footer>
  );
}
