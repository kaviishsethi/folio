"use client";

import { Menu } from "lucide-react";
import styles from "./landing.module.css";

const links = (
  <>
    <a href="#baskets">Baskets</a>
    <a href="#how-it-works">How it works</a>
    <a href="#backtest">Performance</a>
    <a href="#custody">Your wallet</a>
  </>
);

export function SectionLinks() {
  return (
    <>
      <nav className={styles.navLinks} aria-label="Sections">{links}</nav>
      <button className={styles.menuButton} popoverTarget="sections" aria-label="Page sections">
        <Menu aria-hidden size={23} />
      </button>
      <nav
        popover="auto"
        id="sections"
        aria-label="Mobile sections"
        className={styles.menu}
        onClick={(event) => event.currentTarget.hidePopover()}
      >
        {links}
      </nav>
    </>
  );
}
