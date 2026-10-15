/** Reads the PNG signature and the IHDR width/height (bytes 16-23). No pixel comparison: antialiasing differs across OSes. */
export function pngInfo(png: Uint8Array): {
  isPng: boolean;
  width: number;
  height: number;
  bytes: number;
} {
  const b = Buffer.from(png);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return {
    isPng: b.subarray(0, 8).equals(signature),
    width: b.readUInt32BE(16),
    height: b.readUInt32BE(20),
    bytes: b.length,
  };
}
