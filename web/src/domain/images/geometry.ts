import { z } from "zod";
export const imageRectangleSchema = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().positive(),
  height: z.number().positive(),
});
export interface ImageFrame {
  digest: string;
  width: number;
  height: number;
}
export interface ImageRegionLayout {
  coreSize: number;
  halo: number;
  displayScale: number;
}
export type ImageRectangle = z.infer<typeof imageRectangleSchema>;
export interface ImageRegion {
  id: string;
  core: ImageRectangle;
  patch: ImageRectangle;
}

export function intersectionOverUnion(
  a: ImageRectangle,
  b: ImageRectangle,
): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  const shared = width * height;
  return shared / (a.width * a.height + b.width * b.height - shared);
}

/** The source pixel containing a fractional image coordinate. */
export function sourcePixel(point: { x: number; y: number }): ImageRectangle {
  return {
    x: Math.floor(point.x),
    y: Math.floor(point.y),
    width: 1,
    height: 1,
  };
}

export function boundingRectangle(sites: ImageRectangle[]): ImageRectangle {
  const x = Math.min(...sites.map((site) => site.x));
  const y = Math.min(...sites.map((site) => site.y));
  return {
    x,
    y,
    width: Math.max(...sites.map((site) => site.x + site.width)) - x,
    height: Math.max(...sites.map((site) => site.y + site.height)) - y,
  };
}
