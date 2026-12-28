import { useTranslation } from "react-i18next";
import { CENTRE_BADGE_COLOR } from "../../app/theme";
import classes from "./Chart.module.css";

const HEIGHT = 18;

/** The badge "ЦЕНТЪР" of the person in the centre, drawn in SVG (spec 6.1). */
export function CentreBadge({
  x,
  y,
  anchor = "start",
}: {
  x: number;
  y: number;
  /** Whether `x` is the left end or the middle of the badge. */
  anchor?: "start" | "middle";
}) {
  const { t, i18n } = useTranslation();
  const label = t("familyView.centreBadge").toLocaleUpperCase(i18n.resolvedLanguage);
  const width = 32 + 7 * label.length;
  return (
    <g
      className={classes.centreBadge}
      transform={`translate(${anchor === "middle" ? x - width / 2 : x},${y})`}
      aria-hidden
    >
      <rect width={width} height={HEIGHT} rx={HEIGHT / 2} style={{ fill: CENTRE_BADGE_COLOR }} />
      {/* The crosshair icon of "В центъра" (IconCrosshair). */}
      <path
        transform="translate(7,3) scale(0.5)"
        d="M4 8v-2a2 2 0 0 1 2 -2h2M4 16v2a2 2 0 0 0 2 2h2M16 4h2a2 2 0 0 1 2 2v2M16 20h2a2 2 0 0 0 2 -2v-2M9 12h6M12 9v6"
      />
      <text x={23} y={12.6}>
        {label}
      </text>
    </g>
  );
}
