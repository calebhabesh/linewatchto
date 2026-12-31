import { formatPercentage } from "../../app/reliability-analytics";
import styles from "./analytics.module.css";

/** One blue ramp for every filter: it says how much, and the filter says of what. Each cell states its own share. */
export function ShareScale({ max, more = false, children }: {
  /** The largest share shown, at the ramp's strong end. */
  max: number;
  /** Whether something, such as part of today, goes past it. */
  more?: boolean;
  /** The chart's other keys. */
  children?: React.ReactNode;
}) {
  return (
    <ul className={styles.legendList}>
      <li className={styles.scaleRamp}>
        <span>0%</span>
        <span aria-hidden="true">{[0, 1, 2, 3, 4].map((level) => <span key={level} className={styles.scaleSwatch} data-level={level} />)}</span>
        <span>{formatPercentage(max)}{more ? "+" : ""} Affected</span>
      </li>
      {children}
    </ul>
  );
}
