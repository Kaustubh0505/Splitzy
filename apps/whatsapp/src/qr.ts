import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const QRCode = require("qrcode-terminal/vendor/QRCode") as new (
  type: number,
  correctionLevel: number,
) => {
  addData: (text: string) => void;
  make: () => void;
  getModuleCount: () => number;
  isDark: (row: number, column: number) => boolean;
};

export function qrSvg(value: string) {
  const qr = new QRCode(-1, 1);
  qr.addData(value);
  qr.make();
  const size = qr.getModuleCount();
  const modules = [];
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      if (qr.isDark(row, column))
        modules.push(`M${column + 4} ${row + 4}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size + 8} ${size + 8}" width="360" height="360" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${modules.join("")}" fill="black"/></svg>`;
}
