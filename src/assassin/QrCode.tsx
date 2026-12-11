import { useMemo } from "react";
import { encode } from "uqr";

interface QrCodeProps {
  text: string;
  className?: string;
}

/**
 * A QR code for `text`: black on white in either look, with its quiet border,
 * since that's what every camera reads, on screen and on paper.
 */
const QrCode = ({ text, className }: QrCodeProps) => {
  const { size, path } = useMemo(() => {
    const { size, data } = encode(text, { border: 2 });
    const path = data
      .flatMap((row, y) =>
        row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")),
      )
      .join("");
    return { size, path };
  }, [text]);
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      className={className}
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
};

export default QrCode;
