interface UnVectorLogoProps {
  size?: number;
  inverted?: boolean;
  showWordmark?: boolean;
  wordmarkClassName?: string;
}

const MATRIX_SQUARES: Array<{ x: number; y: number; size: number }> = (() => {
  const sizes: Record<number, number> = { 0: 9.6, 1: 5.2, 2: 2.8 };
  const out: Array<{ x: number; y: number; size: number }> = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const d = c - r;
      if (d >= 3) continue;
      const sqSize = sizes[d <= 0 ? 0 : d];
      const cx = c * 12 + 6;
      const cy = r * 12 + 6;
      out.push({
        x: Number((cx - sqSize / 2).toFixed(2)),
        y: Number((cy - sqSize / 2).toFixed(2)),
        size: sqSize,
      });
    }
  }
  return out;
})();

export function UnVectorLogo({
  size = 24,
  inverted = false,
  showWordmark = true,
  wordmarkClassName = "text-[1.0625rem]",
}: UnVectorLogoProps) {
  const fill = inverted ? "#FFFFFF" : "#0B0F17";

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        {MATRIX_SQUARES.map((sq, idx) => (
          <rect
            key={idx}
            x={sq.x}
            y={sq.y}
            width={sq.size}
            height={sq.size}
            fill={fill}
          />
        ))}
      </svg>
      {showWordmark && (
        <span
          className={`font-bold tracking-[-0.03em] leading-none ${wordmarkClassName}`}
          style={{
            fontFamily: "var(--uv-font-brand)",
            color: inverted ? "#FFFFFF" : "var(--uv-brand)",
          }}
        >
          UnVector
        </span>
      )}
    </span>
  );
}
