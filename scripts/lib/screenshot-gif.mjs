import gifenc from "gifenc";
import pngjs from "pngjs";

const { GIFEncoder, applyPalette, quantize } = gifenc;
const { PNG } = pngjs;

/**
 * @param {Buffer[]} pngFrames
 * @param {number} delayMs
 * @returns {Buffer}
 */
export function encodeGif(pngFrames, delayMs) {
  if (pngFrames.length === 0) {
    throw new Error("GIF encoding needs at least one frame");
  }

  const gif = GIFEncoder();
  let width = 0;
  let height = 0;

  for (const frame of pngFrames) {
    const png = PNG.sync.read(frame);
    if (width === 0) {
      width = png.width;
      height = png.height;
    } else if (png.width !== width || png.height !== height) {
      throw new Error("GIF frames must share the same dimensions");
    }
    const palette = quantize(png.data, 256);
    const indexed = applyPalette(png.data, palette);
    gif.writeFrame(indexed, width, height, { palette, delay: delayMs });
  }

  gif.finish();
  return Buffer.from(gif.bytes());
}
