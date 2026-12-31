"use client";

import { useEffect, useState } from "react";
import { prefersReducedMotion } from "../disclosure-motion";
import { followScrollTo } from "../follow-scroll";
import { StatIcon } from "./AnalyticsIcons";
import styles from "./analytics.module.css";

export type AnalyticsSection = { id: string; label: string };

/** Links to the page's parts, marking the one being read. */
export function SectionNav({ sections }: { sections: readonly AnalyticsSection[] }) {
  const [current, setCurrent] = useState<string | undefined>(sections[0]?.id);

  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const passed = sections.filter(({ id }) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        return top !== undefined && top <= 180;
      });
      setCurrent((atEnd ? sections.at(-1) : passed.at(-1) ?? sections[0])?.id);
    };
    const onScroll = () => { frame ||= window.requestAnimationFrame(read); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.cancelAnimationFrame(frame);
    };
  }, [sections]);

  return (
    <nav className={styles.sectionNav} aria-label="Analytics Sections">
      {sections.map(({ id, label }) => (
        <a
          key={id}
          href={`#${id}`}
          data-section={id}
          aria-current={current === id ? "location" : undefined}
          onClick={(event) => {
            const target = document.getElementById(id);
            const page = document.scrollingElement;
            if (!target || !(page instanceof HTMLElement) || event.metaKey || event.ctrlKey || event.shiftKey) return;
            // The charts on the way load as they come into view and push the section down.
            event.preventDefault();
            followScrollTo(target, { scroller: page, still: prefersReducedMotion(target), holdMs: 2500 });
            target.focus({ preventScroll: true });
          }}
        >
          <StatIcon id={id} size={15} />{label}
        </a>
      ))}
    </nav>
  );
}
