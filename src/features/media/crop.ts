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
