import Link from "next/link";

export default function NotFound() {
  return (
    <main className="wrap" style={{ paddingTop: 72, paddingBottom: 72 }}>
      <div className="card" style={{ maxWidth: 520, margin: "0 auto", padding: 28, display: "grid", gap: 14 }}>
        <span className="lbl">404 · Not found</span>
        <h2>This basket or page doesn&apos;t exist.</h2>
        <p className="lbl">Explore live baskets and strategies or build your own rule-based index.</p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 4 }}>
          <Link href="/explore" className="btn ink">
            Explore baskets
          </Link>
          <Link href="/" className="btn">
            Home
          </Link>
        </div>
      </div>
    </main>
  );
}
