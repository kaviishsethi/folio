import bf from "../../data/baskets.json";
import { BRAND } from "@/lib/brand";
import { shortDate } from "@/lib/format";

export function Footer() {
  return (
    <footer className="footer">
      <div className="footer-in">
        <span>
          {BRAND.name} · rules-based Solana baskets · <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Data by CoinGecko API</a>,{" "}
          <a href="https://defillama.com" target="_blank" rel="noreferrer">DefiLlama</a> and{" "}
          <a href="https://www.sec.gov/edgar/searchedgar/companysearch" target="_blank" rel="noreferrer">SEC EDGAR</a> as of {shortDate(bf.snapshot)}
        </span>
        <span>Backtests are simulations after swap costs, not promises. {BRAND.name} never holds your money.</span>
      </div>
    </footer>
  );
}
