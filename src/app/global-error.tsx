"use client";
import { useEffect } from "react";

export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          padding: 24,
          background: "#ffffff",
          color: "#0a0a0a",
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: 460,
            width: "100%",
            padding: 28,
            borderRadius: 14,
            border: "1px solid #e6e6e6",
            display: "grid",
            gap: 12,
          }}
        >
          <span style={{ fontSize: 13, color: "#555555" }}>folio</span>
          <h1 style={{ margin: 0, fontSize: 22, lineHeight: 1.25 }}>Unexpected application error</h1>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "#555555" }}>
            Your wallet and tokens are unaffected. Try again to reload the app.
            {error.digest ? ` (Ref: ${error.digest})` : ""}
          </p>
          <div style={{ display: "flex", gap: 10, paddingTop: 4 }}>
            <button
              type="button"
              onClick={() => retry()}
              style={{
                minHeight: 42,
                padding: "0 18px",
                borderRadius: 8,
                border: 0,
                background: "#0a0a0a",
                color: "#ffffff",
                fontSize: 14,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Try again
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
