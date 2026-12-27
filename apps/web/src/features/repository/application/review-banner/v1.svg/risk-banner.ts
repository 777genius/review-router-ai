import { reviewBannerSvgResponse } from "./response";

const labels = ["Minimal", "Low", "Moderate", "High", "Critical"];
const colors = ["#55d692", "#91d46c", "#f1c76a", "#ffac74", "#ff8496"];
const allowedKeys = new Set(["merge", "security", "layout"]);
const circumference = 2 * Math.PI * 35;
const segmentDash = `${(circumference * 0.15).toFixed(2)} ${(circumference * 0.85).toFixed(2)}`;

function parseLevel(value: string | null): number | null | undefined {
  if (value === "unknown") return null;
  return value !== null && /^[1-5]$/.test(value) ? Number(value) : undefined;
}

function indicator(
  title: string,
  level: number | null,
  x: number,
  y: number,
): string {
  const color = level === null ? "#a6b9ce" : colors[level - 1];
  const label = level === null ? "Insufficient evidence" : labels[level - 1];
  const segments = Array.from({ length: 5 }, (_, index) => {
    const stroke = level !== null && index < level ? color : "#384961";
    return `<circle cx="45" cy="45" r="35" transform="rotate(${-84 + index * 72} 45 45)" fill="none" stroke="${stroke}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${segmentDash}"/>`;
  }).join("");
  const description =
    level === null
      ? ""
      : `<text x="102" y="80" font-size="13" fill="#a6b9ce">Level ${level} of 5</text>`;
  return `<g transform="translate(${x} ${y})">${segments}<text x="45" y="56" text-anchor="middle" fill="${color}" font-size="32" font-weight="700">${level ?? "?"}</text><text x="102" y="32" font-size="17" fill="#a6b9ce">${title}</text><text x="102" y="60" font-size="23" font-weight="700" fill="#f3f7fc">${label}</text>${description}</g>`;
}

export function reviewRiskBannerResponse(request: Request): Response {
  const params = new URL(request.url).searchParams;
  const merge = parseLevel(params.get("merge"));
  const security = parseLevel(params.get("security"));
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

  const compact = layout === "compact";
  const width = compact ? 365 : 730;
  const height = compact ? 222 : 114;
  const describe = (level: number | null) =>
    level === null
      ? "insufficient evidence"
      : `${labels[level - 1]}, level ${level} of 5`;
  const divider = compact ? "M20 111H345" : "M365 18V96";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="risk-title"><title id="risk-title">Merge risk: ${describe(merge)}. Security risk: ${describe(security)}.</title><rect width="${width}" height="${height}" rx="12" fill="#172235"/><path d="${divider}" stroke="#384961"/><g font-family="system-ui, sans-serif">${indicator("Merge risk", merge, 12, 10)}${indicator("Security risk", security, compact ? 12 : 377, compact ? 120 : 10)}</g></svg>`;
  return reviewBannerSvgResponse(request, svg);
}
