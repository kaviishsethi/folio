"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import styles from "./landing.module.css";

/** Native scrolling keeps touch, trackpad and keyboard navigation in sync. */
export function BasketShelf({ children }: { children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const update = () => {
      setAtStart(el.scrollLeft < 1);
      setAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 1);
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, []);

  function step(direction: number) {
    const el = list.current;
    const first = el?.firstElementChild;
    const second = first?.nextElementSibling;
    if (!el || !first || !second) return;
    const distance = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    el.scrollBy({ left: direction * distance });
  }

  return (
    <div className={styles.shelf}>
      <div className={styles.shelfControls}>
        <button aria-label="Previous basket" disabled={atStart} onClick={() => step(-1)}>
          <ArrowLeft size={19} />
        </button>
        <button aria-label="Next basket" disabled={atEnd} onClick={() => step(1)}>
          <ArrowRight size={19} />
        </button>
      </div>
      <ul ref={list} aria-label="Basket backtests" className={styles.basketList}>{children}</ul>
    </div>
  );
}
