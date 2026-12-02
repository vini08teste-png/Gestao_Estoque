import { qrCodeSvgPath } from "@/lib/qr-code";

export function QrCode({ value, label }: { value: string; label: string }) {
  const { path, viewBox } = qrCodeSvgPath(value);
  return <svg viewBox={viewBox} role="img" aria-label={label} shapeRendering="crispEdges">
    <rect width="100%" height="100%" fill="#fff" /><path d={path} fill="#000" />
  </svg>;
}
