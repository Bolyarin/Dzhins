import type { FanLayout } from "./fan";
import { BOX_WIDTH, type ChartLayout } from "./layout";

export interface Point {
  x: number;
  y: number;
}

/** The middle of every box or fan place of a person: several after pedigree collapse. */
function copies(chart: ChartLayout | FanLayout, personId: number): Point[] {
  return "boxes" in chart
    ? chart.boxes
        .filter((box) => box.person.id === personId)
        .map((box) => ({ x: box.x + BOX_WIDTH / 2, y: box.y + box.height / 2 }))
    : chart.places.filter((place) => place.person?.id === personId).map(({ x, y }) => ({ x, y }));
}

/** Where a person is drawn: the copy nearest to the person in the centre (spec 6.1). */
export function nearestCopy(
  chart: ChartLayout | FanLayout,
  personId: number,
  centre: number,
): Point | null {
  const from = copies(chart, centre)[0] ?? { x: 0, y: 0 };
  const distance = (point: Point) => Math.hypot(point.x - from.x, point.y - from.y);
  return copies(chart, personId).reduce<Point | null>(
    (best, point) => (best && distance(best) <= distance(point) ? best : point),
    null,
  );
}
