/* eslint-disable @next/next/no-html-link-for-pages -- full navigation keeps the static guide shell free of client router code */
import { Map } from "lucide-react";
import Image from "next/image";
import { GuideNav } from "./transit-guide-interactive";
import styles from "./transit-guide.module.css";

const footerGroups = [
  {
    title: "Guides",
    links: [
      { href: "/explore", label: "Explore Transit Guides" },
      { href: "/ttc", label: "TTC Subway and LRT" },
      { href: "/go-up", label: "GO and UP Regional Rail" },
    ],
  },
  {
    title: "Reliability",
    links: [
      { href: "/ttc/analytics", label: "TTC Analytics" },
      { href: "/go-up/analytics", label: "GO & UP Analytics" },
      { href: "/ttc/reliability", label: "How It Is Measured" },
    ],
  },
];

export default function TransitGuideLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // The script below applies the saved theme to this element before React hydrates it.
  return (
    <div className={`${styles.site} linewatch-shell dark`} data-guide-shell suppressHydrationWarning>
      <script
        dangerouslySetInnerHTML={{
          __html: `(function(){try{var s=document.currentScript.parentElement,t=localStorage.getItem("linewatch-theme-v1"),h=localStorage.getItem("linewatch-high-contrast-enabled-v1")==="true",m=localStorage.getItem("linewatch-reduced-motion-enabled-v1")==="true";s.classList.toggle("dark",t!=="light"||h);s.classList.toggle("high-contrast",h);s.classList.toggle("motion-paused",m)}catch(e){}})();`,
        }}
      />
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <a className={styles.brand} href="/" aria-label="LineWatchTO interactive dashboard">
            <Image src="/assets/linewatch/logo.svg" alt="" width={34} height={34} />
            <span className={styles.brandWordmark}>LineWatchTO</span>
          </a>
          <GuideNav />
          <a className={styles.headerDashboardBtn} href="/" aria-label="Open LineWatchTO map">
            <Map size={16} aria-hidden="true" />
            <span>Open Map</span>
          </a>
        </div>
      </header>
      {children}
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <a className={styles.brand} href="/" aria-label="LineWatchTO interactive dashboard">
              <Image src="/assets/linewatch/logo.svg" alt="" width={28} height={28} />
              <span className={styles.brandWordmark}>LineWatchTO</span>
            </a>
            <p>
              An unofficial, independent transit dashboard for Toronto. Confirm time-sensitive travel with{" "}
              <a href="https://www.ttc.ca/" target="_blank" rel="noreferrer" className={styles.link}>TTC.ca</a>{" "}
              or{" "}
              <a href="https://www.gotransit.com/" target="_blank" rel="noreferrer" className={styles.link}>GOTransit.com</a>.
            </p>
          </div>
          <nav className={styles.footerNav} aria-label="Guides and resources">
            {footerGroups.map((group) => (
              <div key={group.title}>
                <h2>{group.title}</h2>
                <ul>
                  {group.links.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className={styles.footerBottom}>
          <span>Times are shown in Toronto local time. Static guides do not guarantee current service.</span>
          <span>
            <a href="/privacy">Privacy Policy</a>
            <a href="/terms">Terms of Use</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
