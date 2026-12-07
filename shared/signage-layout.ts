import type { DisplaySettings, PartTextStyle, SignageLayout, SignagePart } from "./display-settings";
import type { BoardTextField } from "./display-settings";

export const defaultTextStyle: PartTextStyle = { font: "gothic", fontSize: 48, color: "#ffffff", weight: 700, italic: false, underline: false, align: "left", blink: false };
export const partNames: Record<SignagePart["kind"], string> = { departures: "発車案内", ticker: "スクロール文", text: "テキスト", media: "写真・動画", clock: "時計", shape: "図形" };
export const boardTextNames: Record<BoardTextField, string> = { lineName: "路線名", lineSecondary: "路線名の補助表記", directionName: "方面", directionSecondary: "方面の補助表記", departureTime: "発車時刻", trainType: "種別", destinationName: "行き先", destinationSecondary: "行き先の補助表記" };
export const snap = (value: number) => Math.round(value / 2) * 2;
export function fitPart(part: SignagePart): SignagePart {
  const width = Math.min(100, Math.max(8, part.width)), height = Math.min(100, Math.max(6, part.height));
  return { ...part, width, height, x: Math.max(0, Math.min(100 - width, part.x)), y: Math.max(0, Math.min(100 - height, part.y)) };
}
export function initialLayout(settings: DisplaySettings): SignageLayout {
  const hasTicker = !!settings.tickerText.trim() || !!settings.ticker?.segments.some(segment => segment.text.trim());
  const hasMedia = !!settings.media?.length;
  const alongside = hasMedia && settings.mediaLayout !== "alternating" && settings.selectedRoutes.length > 0;
  const height = hasTicker ? 88 : 100;
  return { parts: [
    ...(settings.selectedRoutes.length || !hasMedia ? [{ id: "departures", kind: "departures" as const, x: 0, y: 0, width: alongside ? 66 : 100, height }] : []),
    ...(hasMedia ? [{ id: "media", kind: "media" as const, x: alongside ? 68 : 0, y: 0, width: alongside ? 32 : 100, height }] : []),
    ...(hasTicker ? [{ id: "ticker", kind: "ticker" as const, x: 0, y: 88, width: 100, height: 12 }] : []),
  ] };
}
export function effectiveLayout(settings: DisplaySettings): SignageLayout {
  return settings.layout ?? initialLayout(settings);
}
function invalidLayout(): never { throw new Error("パーツの位置・大きさ・文字設定を確認してください。"); }
const finiteRange = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
const partColor = (value: unknown): value is string => typeof value === "string" && (value === "transparent" || /^#[0-9a-f]{6}$/i.test(value));
function parseTextStyle(value: unknown): PartTextStyle {
  const s = value as PartTextStyle;
  if (!s || typeof s !== "object" || !["gothic", "mincho", "custom"].includes(s.font) || !Number.isFinite(s.fontSize) || s.fontSize < 12 || s.fontSize > 240
    || typeof s.color !== "string" || !/^#[0-9a-f]{6}$/i.test(s.color) || ![400, 700].includes(s.weight) || !["left", "center", "right"].includes(s.align)
    || ![s.italic, s.underline, s.blink].every(b => typeof b === "boolean")) return invalidLayout();
  const style: PartTextStyle = { font: s.font, fontSize: s.fontSize, color: s.color, weight: s.font === "mincho" ? 400 : s.weight, italic: s.italic, underline: s.underline, align: s.align, blink: s.blink };
  if (s.fit !== undefined) { if (!["wrap", "condense", "flatten"].includes(s.fit)) return invalidLayout(); style.fit = s.fit; }
  if (s.writingMode !== undefined) { if (!["horizontal", "vertical"].includes(s.writingMode)) return invalidLayout(); style.writingMode = s.writingMode; }
  if (s.letterSpacing !== undefined) { if (!finiteRange(s.letterSpacing, -10, 50)) return invalidLayout(); style.letterSpacing = s.letterSpacing; }
  if (s.lineHeight !== undefined) { if (!finiteRange(s.lineHeight, .5, 3)) return invalidLayout(); style.lineHeight = s.lineHeight; }
  return style;
}
/** Validate persisted layouts as well as commands; all coordinates are percentages. */
export function parseLayout(value: unknown): SignageLayout {
  const invalid = invalidLayout;
  if (!value || typeof value !== "object" || !Array.isArray((value as SignageLayout).parts) || (value as SignageLayout).parts.length > 50) return invalid();
  const parts = (value as SignageLayout).parts.map((p): SignagePart => {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id || p.id.length > 100 || !Object.hasOwn(partNames, p.kind)
      || ![p.x, p.y, p.width, p.height].every(n => typeof n === "number" && Number.isFinite(n))
      || p.x < 0 || p.y < 0 || p.width < 8 || p.height < 6 || p.x + p.width > 100.001 || p.y + p.height > 100.001) return invalid();
    const part: SignagePart = { id: p.id, kind: p.kind, x: p.x, y: p.y, width: p.width, height: p.height };
    if (p.routeIndex !== undefined) { if (!Number.isInteger(p.routeIndex) || p.routeIndex < 0 || p.routeIndex > 99) return invalid(); part.routeIndex = p.routeIndex; }
    if (p.mediaId !== undefined) { if (typeof p.mediaId !== "string" || p.mediaId.length > 100) return invalid(); part.mediaId = p.mediaId; }
    if (p.text !== undefined) { if (typeof p.text !== "string" || p.text.length > 2000) return invalid(); part.text = p.text; }
    if (p.style !== undefined) part.style = parseTextStyle(p.style);
    if (p.textVariant !== undefined) { if (!["plain", "screen", "curved", "mask"].includes(p.textVariant)) return invalid(); part.textVariant = p.textVariant; }
    if (p.curve !== undefined) { if (!finiteRange(p.curve, -180, 180)) return invalid(); part.curve = p.curve; }
    if (p.scrollSpeed !== undefined) { if (!finiteRange(p.scrollSpeed, 5, 120)) return invalid(); part.scrollSpeed = p.scrollSpeed; }
    if (p.mediaFit !== undefined) { if (!["cover", "contain"].includes(p.mediaFit)) return invalid(); part.mediaFit = p.mediaFit; }
    if (p.crop !== undefined) {
      if (!p.crop || typeof p.crop !== "object" || !finiteRange(p.crop.x, 0, 100) || !finiteRange(p.crop.y, 0, 100) || !finiteRange(p.crop.zoom, 1, 5)) return invalid();
      part.crop = { x: p.crop.x, y: p.crop.y, zoom: p.crop.zoom };
    }
    if (p.shape !== undefined) { if (!["rectangle", "rounded", "ellipse", "triangle", "diamond", "star", "hexagon", "line", "arrow"].includes(p.shape)) return invalid(); part.shape = p.shape; }
    for (const key of ["fill", "stroke"] as const) {
      if (p[key] !== undefined) { if (!partColor(p[key])) return invalid(); part[key] = p[key]; }
    }
    for (const [key, min, max] of [["strokeWidth", 0, 30], ["rotation", -360, 360], ["opacity", 0, 1]] as const) {
      if (p[key] !== undefined) { if (!finiteRange(p[key], min, max)) return invalid(); part[key] = p[key]; }
    }
    if (p.fieldText !== undefined || p.fieldStyles !== undefined) {
      for (const prop of ["fieldText", "fieldStyles"] as const) {
        const fields = p[prop]; if (fields === undefined) continue;
        if (!fields || typeof fields !== "object" || Array.isArray(fields)) return invalid();
        for (const key of Object.keys(fields)) if (!Object.hasOwn(boardTextNames, key)) return invalid();
      }
      if (p.fieldText) {
        part.fieldText = {};
        for (const [key, text] of Object.entries(p.fieldText)) { if (typeof text !== "string" || text.length > 200) return invalid(); part.fieldText[key as BoardTextField] = text; }
      }
      if (p.fieldStyles) {
        part.fieldStyles = {};
        for (const [key, style] of Object.entries(p.fieldStyles)) {
          part.fieldStyles[key as BoardTextField] = parseTextStyle(style);
        }
      }
    }
    return part;
  });
  if (new Set(parts.map(p => p.id)).size !== parts.length) return invalid();
  return { parts };
}
