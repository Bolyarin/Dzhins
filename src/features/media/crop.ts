import type { Area } from "react-easy-crop";
import { CROP_SCALE, type Crop } from "../../api/media";

/** The largest centred square, until the cropper reports where the frame is. */
export function centredSquare(width: number | null, height: number | null): Crop {
  if (!width || !height || width === height) {
    return { x: 0, y: 0, width: CROP_SCALE, height: CROP_SCALE };
  }
  if (width > height) {
    const part = Math.round((height / width) * CROP_SCALE);
    return { x: Math.floor((CROP_SCALE - part) / 2), y: 0, width: part, height: CROP_SCALE };
  }
  const part = Math.round((width / height) * CROP_SCALE);
  return { x: 0, y: Math.floor((CROP_SCALE - part) / 2), width: CROP_SCALE, height: part };
}

/**
 * A square around a person marked on a photo, a little bigger than the mark: where the
 * profile photo crop starts (spec 6.9).
 */
export function squareAround(area: Crop, width: number | null, height: number | null): Crop {
  if (!width || !height) return area;
  const centreX = ((area.x + area.width / 2) / CROP_SCALE) * width;
  const centreY = ((area.y + area.height / 2) / CROP_SCALE) * height;
  const marked = Math.max((area.width / CROP_SCALE) * width, (area.height / CROP_SCALE) * height);
  const side = Math.min(width, height, marked * 1.4);
  const left = Math.min(Math.max(0, centreX - side / 2), width - side);
  const top = Math.min(Math.max(0, centreY - side / 2), height - side);
  const scale = (value: number, size: number) => Math.round((value / size) * CROP_SCALE);
  return {
    x: scale(left, width),
    y: scale(top, height),
    width: Math.min(CROP_SCALE, scale(side, width)),
    height: Math.min(CROP_SCALE, scale(side, height)),
  };
}

/** react-easy-crop reports percentages (0–100); the tree keeps ten-thousandths. */
export function cropFromArea(area: Area): Crop {
  const scale = (percent: number) =>
    Math.min(CROP_SCALE, Math.max(0, Math.round(percent * (CROP_SCALE / 100))));
  const x = scale(area.x);
  const y = scale(area.y);
  return {
    x,
    y,
    width: Math.max(1, Math.min(CROP_SCALE - x, scale(area.width))),
    height: Math.max(1, Math.min(CROP_SCALE - y, scale(area.height))),
  };
}
