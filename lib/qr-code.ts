import "server-only";
import { QRCodeDecoderErrorCorrectionLevel, QRCodeEncoder } from "@zxing/library";

/** Gera o QR code como caminho SVG (um quadrado por módulo, com margem de 4 módulos). Usa a biblioteca de códigos já instalada. */
export function qrCodeSvgPath(content: string) {
  const matrix = QRCodeEncoder.encode(content, QRCodeDecoderErrorCorrectionLevel.M).getMatrix();
  const size = matrix.getWidth();
  const quiet = 4;
  let path = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (matrix.get(x, y) === 1) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  }
  return { path, viewBox: `0 0 ${size + quiet * 2} ${size + quiet * 2}` };
}
