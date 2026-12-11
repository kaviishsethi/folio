"use client";
import Link from "next/link";
import { useEffect } from "react";

export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="wrap" style={{ paddingTop: 64, paddingBottom: 64 }}>
      <div className="card" style={{ maxWidth: 520, margin: "0 auto", padding: 28, display: "grid", gap: 14 }}>
        <span className="lbl">Something went wrong</span>
        <h2>We couldn&apos;t load this view right now.</h2>
        <p className="lbl">
          Your wallet and tokens are unaffected. Try reloading this page or jump back to Explore.
          {error.digest ? ` (Ref: ${error.digest})` : ""}
        </p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 4 }}>
          <button type="button" className="btn ink" onClick={() => retry()}>
            Try again
          </button>
          <Link href="/explore" className="btn">
            Back to Explore
          </Link>
        </div>
      </div>
    </main>
  );
}
