import { reviewBannerWidths } from "./dimensions";
import { reviewBannerSvgResponse } from "./response";

const labels = ["Minimal", "Low", "Moderate", "High", "Critical"];
const colors = ["#55d692", "#91d46c", "#f1c76a", "#ffac74", "#ff8496"];
const allowedKeys = new Set(["merge", "security", "layout"]);
const circumference = 2 * Math.PI * 35;
const segmentDash = `${(circumference * 0.15).toFixed(2)} ${(circumference * 0.85).toFixed(2)}`;

export function parseRiskLevel(
  value: string | null,
): number | null | undefined {
  if (value === "unknown") return null;
  return value !== null && /^[1-5]$/.test(value) ? Number(value) : undefined;
}

function indicator(
  title: string,
  level: number | null,
  x: number,
  y: number,
  scale: number,
  tone: {
    readonly muted: string;
    readonly ink: string;
    readonly track: string;
  },
): string {
  const color = level === null ? tone.muted : colors[level - 1];
  const label = level === null ? "Insufficient evidence" : labels[level - 1];
  const segments = Array.from({ length: 5 }, (_, index) => {
    const stroke = level !== null && index < level ? color : tone.track;
    return `<circle cx="45" cy="45" r="35" transform="rotate(${-84 + index * 72} 45 45)" fill="none" stroke="${stroke}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${segmentDash}"/>`;
  }).join("");
  const description =
    level === null
      ? ""
      : `<text x="102" y="80" font-size="13" fill="${tone.muted}">Level ${level} of 5</text>`;
  return `<g transform="translate(${x} ${y}) scale(${scale})">${segments}<text x="45" y="56" text-anchor="middle" fill="${color}" font-size="32" font-weight="700">${level ?? "?"}</text><text x="102" y="32" font-size="17" fill="${tone.muted}">${title}</text><text x="102" y="60" font-size="23" font-weight="700" fill="${tone.ink}">${label}</text>${description}</g>`;
}

export function reviewRiskBannerResponse(request: Request): Response {
  const params = new URL(request.url).searchParams;
  const merge = parseRiskLevel(params.get("merge"));
  const security = parseRiskLevel(params.get("security"));
  const layout = params.get("layout") ?? "wide";
  if (
    merge === undefined ||
    security === undefined ||
    (layout !== "wide" && layout !== "compact") ||
    [...params.keys()].some(
      (key) => !allowedKeys.has(key) || params.getAll(key).length !== 1,
    )
  ) {
    return reviewBannerSvgResponse(request, null);
  }

  const width = reviewBannerWidths[layout];
  const height = reviewRiskHeight(layout);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="risk-title"><title id="risk-title">${describeRisks(merge, security)}</title><rect width="${width}" height="${height}" rx="8" fill="#172235"/>${renderRiskIndicators(layout, merge, security)}</svg>`;
  return reviewBannerSvgResponse(request, svg);
}

export function reviewRiskHeight(layout: "wide" | "compact"): number {
  return layout === "compact" ? 272 : 168;
}

export function describeRisks(
  merge: number | null,
  security: number | null,
): string {
  const describe = (level: number | null) =>
    level === null
      ? "insufficient evidence"
      : `${labels[level - 1]}, level ${level} of 5`;
  return `Merge risk: ${describe(merge)}. Security risk: ${describe(security)}.`;
}

export function renderRiskIndicators(
  layout: "wide" | "compact",
  merge: number | null,
  security: number | null,
  tone = { muted: "#a6b9ce", ink: "#f3f7fc", track: "#384961" },
): string {
  const compact = layout === "compact";
  const width = reviewBannerWidths[layout];
  const height = reviewRiskHeight(layout);
  const scale = compact ? 1.18 : 1.5;
  const columnWidth = compact ? width : width / 2;
  const rowHeight = compact ? height / 2 : height;
  const indicatorWidth = 336;
  const indicatorHeight = 90;
  const x = (columnWidth - indicatorWidth * scale) / 2;
  const y = (rowHeight - indicatorHeight * scale) / 2;
  return `<g font-family="system-ui, sans-serif">${indicator("Merge risk", merge, x, y, scale, tone)}${indicator("Security risk", security, compact ? x : x + columnWidth, compact ? y + rowHeight : y, scale, tone)}</g>`;
}
