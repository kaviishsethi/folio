import styles from "./landing.module.css";

// Project a regularly milled edge onto the front half of an ellipse. The lines
// bunch up at the ends, so the metal has depth even in a single ink.
const milling = Array.from({ length: 121 }, (_, i) => {
  const angle = (Math.PI * i) / 120;
  return `M${(144 * Math.cos(angle)).toFixed(1)} ${(72 * Math.sin(angle)).toFixed(1)}v23`;
}).join("");

/** An engraved stack for the landing page. The SVG is part of the server HTML. */
export function BasketIllustration() {
  return (
    <svg viewBox="0 0 380 360" aria-hidden="true" className={styles.coins} fill="none">
      <defs>
        <pattern id="coin-dots" width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.9" fill="currentColor" />
        </pattern>
        <pattern id="coin-lines" width="3.5" height="3.5" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">
          <path d="M0 0v4" stroke="currentColor" strokeWidth="1.5" />
        </pattern>
        <g id="coin">
          <path d="M-144 0v23a144 72 0 0 0 288 0V0" fill="var(--ground)" stroke="currentColor" strokeWidth="2" />
          <path d={milling} stroke="currentColor" strokeWidth="1.5" />
          <path fill="none" d="M-144 19a144 72 0 0 0 288 0" stroke="currentColor" strokeWidth="2" />
          <ellipse rx="144" ry="72" stroke="currentColor" strokeWidth="2" />
          <ellipse rx="138" ry="69" stroke="currentColor" />
          <ellipse rx="129" ry="64.5" stroke="currentColor" strokeDasharray="1 3" strokeWidth="5" />
          <ellipse rx="121" ry="60.5" stroke="currentColor" strokeWidth="1.5" />
        </g>
        <g id="coin-shadow">
          <ellipse rx="120" ry="60" fill="url(#coin-dots)" />
          <ellipse cy="-13" rx="118" ry="53" fill="url(#coin-lines)" />
        </g>
      </defs>
      <g transform="translate(190 168) rotate(-13)">
        <g className={styles.lowerCoin} transform="translate(0 82)">
          <use href="#coin" fill="var(--ground)" />
          <use href="#coin-shadow" />
        </g>
        <g color="var(--pop)">
          <use href="#coin" fill="var(--ground)" />
          <use href="#coin-shadow" />
        </g>
        <g className={styles.upperCoin} transform="translate(0 -82)">
          <use href="#coin" fill="var(--ground)" />
          <ellipse rx="120" ry="60" fill="url(#coin-dots)" />
          <ellipse rx="105" ry="52.5" fill="var(--ground)" stroke="currentColor" />
          <g transform="scale(1 .5) rotate(-10)" fill="var(--pop)" stroke="var(--pop)" strokeLinejoin="round" strokeWidth="4">
            <path d="M-66-30l24-25H66L42-30zM-66-12.5h108l24 25H-42zM-66 55l24-25H66L42 55z" />
          </g>
        </g>
      </g>
    </svg>
  );
}
