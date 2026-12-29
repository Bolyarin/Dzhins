import classes from "./Selection.module.css";

/** The check of a chosen person (spec 4.4), drawn in SVG around a point. */
export function SelectionMark({ x, y, radius = 9 }: { x: number; y: number; radius?: number }) {
  return (
    <g
      className={classes.mark}
      transform={`translate(${x},${y}) scale(${radius / 9})`}
      data-chosen-mark
      aria-hidden
    >
      <circle r={9} />
      <path d="M-4,0.5L-1.2,3.3L4,-2.8" />
    </g>
  );
}
