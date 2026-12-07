import { useEffect, useId, useState, type CSSProperties, type ReactNode } from "react";
import type { MediaItem, PartTextStyle, SignagePart } from "../../shared/display-settings";
import { defaultTextStyle } from "../../shared/signage-layout";
import { partTextStyle } from "../../shared/part-text-style";
import { sitePath } from "../../shared/app-urls";
import { useAssetUrl } from "../../shared/media-storage";

export function partMediaStyle(part: SignagePart): CSSProperties {
  return { "--part-media-fit": part.mediaFit ?? "cover", "--part-crop-x": `${part.crop?.x ?? 50}%`,
    "--part-crop-y": `${part.crop?.y ?? 50}%`, "--part-crop-zoom": part.crop?.zoom ?? 1 } as CSSProperties;
}

function textLines(text: string, available: number, measure: (text: string) => number, wrap: boolean): string[] {
  return text.split("\n").flatMap(paragraph => {
    if (!wrap || !paragraph) return [paragraph];
    const lines: string[] = []; let current = "";
    for (const character of Array.from(paragraph)) {
      if (current && measure(current + character) > available) { lines.push(current); current = character; }
      else current += character;
    }
    lines.push(current); return lines;
  });
}

/** SVG glyphs let photos and playing videos share the exact same text clipping path. */
export function DesignedText({ part, text, media, customFontUrl }: { part: SignagePart; text: string; media?: MediaItem; customFontUrl?: string }) {
  const id = `part-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [, fontsChanged] = useState(0);
  useEffect(() => {
    let alive = true;
    const changed = () => { if (alive) fontsChanged(v => v + 1); };
    void document.fonts.ready.then(changed); document.fonts.addEventListener("loadingdone", changed);
    return () => { alive = false; document.fonts.removeEventListener("loadingdone", changed); };
  }, []);
  const style: PartTextStyle = { ...defaultTextStyle, ...part.style };
  const css = partTextStyle(style);
  const width = part.width * 16, height = part.height * 7.875;
  const padding = 6.4, available = Math.max(1, width - padding * 2), innerHeight = Math.max(1, height - padding * 2);
  const customFamily = customFontUrl ? `DTISCustom${Array.from(customFontUrl).reduce((h, c) => ((h * 31) ^ c.charCodeAt(0)) >>> 0, 0)}` : "";
  const family = style.font === "custom" ? `Inter, Helvetica, ${customFamily || '"BIZ UDPGothic"'}, sans-serif` : css.fontFamily!;
  const context = document.createElement("canvas").getContext("2d");
  if (context) context.font = `${style.italic ? "italic " : ""}${style.font === "mincho" ? 400 : style.weight} ${style.fontSize}px ${family}`;
  const measure = (value: string) => {
    if (!context) return Array.from(value).length * style.fontSize;
    return context.measureText(value).width + Math.max(0, Array.from(value).length - 1) * (style.letterSpacing ?? 0);
  };
  const vertical = style.writingMode === "vertical", screen = part.textVariant === "screen";
  const lines = textLines(text, vertical ? innerHeight : available, vertical ? value => Array.from(value).length * (style.fontSize + (style.letterSpacing ?? 0)) : measure,
    !screen && (vertical ? style.fit !== "flatten" : style.fit !== "condense"));
  const maxLength = Math.max(1, ...lines.map(measure));
  const lineHeight = style.fontSize * (style.lineHeight ?? 1.3);
  const textCss: CSSProperties = { fontFamily: family, fontSize: style.fontSize, fontWeight: style.font === "mincho" ? 400 : style.weight,
    fontStyle: style.italic ? "italic" : "normal", textDecoration: style.underline ? "underline" : "none", letterSpacing: style.letterSpacing ?? 0, fill: style.color };
  let glyphs: ReactNode;
  if (part.textVariant === "curved") {
    const bend = (part.curve ?? 60) / 180 * Math.max(0, height - style.fontSize * 1.5);
    const baseline = height / 2 + style.fontSize * .3;
    const path = `M ${padding} ${baseline + bend / 2} Q ${width / 2} ${baseline - bend} ${width - padding} ${baseline + bend / 2}`;
    glyphs = <><defs><path id={`${id}-curve`} d={path} /></defs><text style={textCss} textAnchor="middle"><textPath href={`#${id}-curve`} startOffset="50%" textLength={maxLength > available ? available : undefined} lengthAdjust="spacingAndGlyphs">{text.replace(/\n/g, " ")}</textPath></text></>;
  } else if (screen) {
    const content = text.replace(/\n/g, " "), length = measure(content);
    const scrollCss = { "--screen-start": `${vertical ? height : width}px`, "--screen-end": `${-Math.max(length, style.fontSize)}px`, animationDuration: `${((vertical ? height : width) + length) / (part.scrollSpeed ?? 60)}s` } as CSSProperties;
    glyphs = <g className={`screen-text-track${vertical ? " is-vertical" : ""}`} style={scrollCss}><text x={vertical ? width - padding - style.fontSize / 2 : 0} y={vertical ? 0 : Math.min(height - padding, padding + style.fontSize)} style={{ ...textCss, writingMode: vertical ? "vertical-rl" : "horizontal-tb" }}>{content}</text></g>;
  } else if (vertical) {
    const longest = Math.max(1, ...lines.map(line => Array.from(line).length * (style.fontSize + (style.letterSpacing ?? 0))));
    const sy = style.fit === "flatten" ? Math.min(1, innerHeight / longest) : 1;
    const sx = style.fit === "condense" ? Math.min(1, available / (lines.length * lineHeight)) : 1;
    glyphs = <>{lines.map((line, index) => <text key={index} transform={`translate(${width - padding},${padding}) scale(${sx},${sy})`} x={-style.fontSize / 2 - index * lineHeight} y={style.align === "center" ? innerHeight / sy / 2 : style.align === "right" ? innerHeight / sy : 0} textAnchor={style.align === "center" ? "middle" : style.align === "right" ? "end" : "start"} style={{ ...textCss, writingMode: "vertical-rl" }}>{line}</text>)}</>;
  } else {
    const sy = style.fit === "flatten" ? Math.min(1, innerHeight / Math.max(style.fontSize, lines.length * lineHeight)) : 1;
    const anchor = style.align === "center" ? "middle" : style.align === "right" ? "end" : "start";
    const x = style.align === "center" ? width / 2 : style.align === "right" ? width - padding : padding;
    glyphs = <>{lines.map((line, index) => <text key={index} transform={`translate(0,${padding}) scale(1,${sy})`} x={x} y={style.fontSize * .88 + index * lineHeight} textAnchor={anchor} style={textCss} textLength={style.fit === "condense" && measure(line) > available ? available : undefined} lengthAdjust="spacingAndGlyphs">{line}</text>)}</>;
  }
  return <TextSurface part={part} width={width} height={height} id={id} media={media} glyphs={glyphs} />;
}

function TextSurface({ part, width, height, id, media, glyphs }: { part: SignagePart; width: number; height: number; id: string; media?: MediaItem; glyphs: ReactNode }) {
  const asset = useAssetUrl(part.textVariant === "mask" ? media?.url : undefined);
  const mask = part.textVariant === "mask";
  return <svg className={`designed-text${part.style?.blink ? " ticker-blink" : ""}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={part.text || "時計"}>
    {mask && media && asset.url ? <><defs><clipPath id={`${id}-mask`}>{glyphs}</clipPath></defs><g clipPath={`url(#${id}-mask)`}>
      <foreignObject width={width} height={height}><div className="text-mask-media" style={partMediaStyle(part)}>
        {asset.url && (media.kind === "video" ? <video src={asset.url} aria-label={media.alt || "テキスト内の動画"} autoPlay muted playsInline loop preload="auto" /> : <img src={asset.url} alt={media.alt} />)}
      </div></foreignObject></g></> : glyphs}
    {mask && <title>{!media ? "画像・動画を選択すると文字の中に表示します" : asset.error || (asset.loading ? "文字に入れる画像・動画を読み込んでいます" : "画像・動画を文字でクリッピングしています")}</title>}
  </svg>;
}

export function DesignedShape({ part }: { part: SignagePart }) {
  const properties = { fill: part.fill ?? "#ffffff", stroke: part.stroke ?? "transparent", strokeWidth: part.strokeWidth ?? 0, vectorEffect: "non-scaling-stroke" as const };
  const shape = part.shape ?? "rectangle";
  const polygon = { triangle: "50,3 98,97 2,97", diamond: "50,2 98,50 50,98 2,50", star: "50,2 61,36 97,36 68,58 79,94 50,72 21,94 32,58 3,36 39,36", hexagon: "25,3 75,3 98,50 75,97 25,97 2,50" };
  if (shape === "arrow") return <div className="part-arrow" style={{ backgroundColor: part.fill ?? "#ffffff", maskImage: `url("${sitePath("assets/arrow.svg")}")`, WebkitMaskImage: `url("${sitePath("assets/arrow.svg")}")` }} />;
  return <svg className="designed-shape" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="図形">
    {shape === "ellipse" ? <ellipse cx="50" cy="50" rx="47" ry="47" {...properties} /> : shape === "line" ? <line x1="2" y1="50" x2="98" y2="50" {...properties} stroke={part.stroke && part.stroke !== "transparent" ? part.stroke : part.fill ?? "#ffffff"} strokeWidth={part.strokeWidth || 4} /> : shape in polygon ? <polygon points={polygon[shape as keyof typeof polygon]} {...properties} /> : <rect x="2" y="2" width="96" height="96" rx={shape === "rounded" ? 14 : 0} {...properties} />}
  </svg>;
}
