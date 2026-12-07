import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCloudFacility } from "../cloud-protocol";
import { effectiveDisplaySettings, withOutputSettings, type FacilitySettings, type SignagePart } from "../display-settings";
import { defaultTextStyle, fitPart, parseLayout } from "../signage-layout";
import { parseServiceStatus, delayedTime } from "../service-status";

const facility: FacilitySettings = { facilityName: "", directionDisplayMode: "separate", selectedRoutes: [], tickerText: "", updatedAt: "",
  devices: [{ id: "a", code: "LCD-1", name: "入口", type: "lcd", enabled: true }, { id: "b", code: "LCD-2", name: "受付", type: "lcd", enabled: true }] };

test("layout, individual board text, service status and separate animations survive a cloud round trip for one output", () => {
  const settings = { ...effectiveDisplaySettings(facility), selectedRoutes: [{ railway: "rail", station: "station", direction: "out", service: { status: "delayed" as const, delayMinutes: 12, message: "12分遅れ" } }],
    transition: "zoom" as const, departureAnimation: "slide" as const, layout: { parts: [{ id: "board", kind: "departures" as const, x: 2, y: 4, width: 96, height: 80,
      fieldText: { lineName: "東京メトロ半蔵門線" }, fieldStyles: { lineName: { ...defaultTextStyle, blink: true, color: "#ff3300" } } },
      { id: "text", kind: "text" as const, x: 2, y: 88, width: 80, height: 12, text: "足元にご注意ください", style: { ...defaultTextStyle, font: "mincho" as const, weight: 700 as const } }] } };
  const parsed = normalizeCloudFacility(withOutputSettings(facility, "a", settings));
  const result = effectiveDisplaySettings(parsed, "a");
  assert.equal(result.departureAnimation, "slide"); assert.equal(result.transition, "zoom");
  assert.deepEqual(result.selectedRoutes[0].service, settings.selectedRoutes[0].service);
  assert.equal(result.layout?.parts[0].fieldStyles?.lineName?.blink, true);
  assert.equal(result.layout?.parts[1].style?.weight, 400);
  assert.equal(effectiveDisplaySettings(parsed, "b").layout, undefined);
  assert.equal(effectiveDisplaySettings(parsed, "b").selectedRoutes.length, 0);
});
test("invalid persisted parts cannot escape the canvas or inject unvalidated text styles", () => {
  const part = { id: "a", kind: "text", x: 0, y: 0, width: 40, height: 20, text: "案内" };
  for (const patch of [{ x: -1 }, { x: 80 }, { width: 0 }, { height: NaN }, { kind: "__proto__" }, { style: { ...defaultTextStyle, color: "red;background:url(x)" } }, { fieldStyles: { lineName: { ...defaultTextStyle, fontSize: 500 } } }, { fieldText: { unsafe: "x" } }]) {
    assert.throws(() => parseLayout({ parts: [{ ...part, ...patch }] }));
  }
  assert.throws(() => parseLayout({ parts: [part, part] }));
  assert.throws(() => parseLayout({ parts: Array.from({ length: 51 }, (_, i) => ({ ...part, id: String(i) })) }));
  assert.deepEqual(fitPart({ ...part, kind: "text", x: 95, y: -2, width: 30, height: 20 }), { ...part, x: 70, y: 0, width: 30, height: 20 });
});
test("service overrides reject invalid delay minutes and adjusted times cross midnight", () => {
  assert.equal(delayedTime("23:58", 7), "00:05"); assert.equal(delayedTime("24:10", 5), "00:15");
  for (const delayMinutes of [-1, 0, .5, 361, NaN]) assert.throws(() => parseServiceStatus({ status: "delayed", delayMinutes, message: "" }));
  assert.equal(parseServiceStatus({ status: "suspended", delayMinutes: 0, message: "運転再開未定" }).status, "suspended");
});

test("designed text, clipping media, crop and shapes survive a validated cloud round trip", () => {
  const text: SignagePart = { id: "mask", kind: "text", x: 2, y: 2, width: 80, height: 30, text: "街の風景", textVariant: "mask", mediaId: "photo",
    style: { ...defaultTextStyle, fit: "condense", writingMode: "vertical", letterSpacing: 2, lineHeight: 1.5 },
    crop: { x: 28, y: 72, zoom: 2.4 }, mediaFit: "cover", opacity: .7, rotation: -20 };
  const parts: SignagePart[] = [text,
    { ...text, id: "screen", textVariant: "screen", scrollSpeed: 80 },
    { ...text, id: "curved", textVariant: "curved", curve: -120 },
    { id: "shape", kind: "shape", x: 0, y: 50, width: 25, height: 20, shape: "arrow", fill: "#ffcc00", stroke: "transparent", strokeWidth: 3 }];
  const next = withOutputSettings(facility, "a", { ...effectiveDisplaySettings(facility), layout: { parts } });
  assert.deepEqual(effectiveDisplaySettings(normalizeCloudFacility(next), "a").layout, { parts });
});

test("new visual properties reject out-of-range, non-finite and untrusted values", () => {
  const part: SignagePart = { id: "text", kind: "text", x: 0, y: 0, width: 50, height: 50 };
  for (const patch of [
    { textVariant: "html" }, { shape: "__proto__" }, { curve: 181 }, { scrollSpeed: 0 }, { mediaFit: "stretch" },
    { opacity: NaN }, { opacity: 1.1 }, { rotation: Infinity }, { strokeWidth: -1 }, { fill: "url(https://example.com)" },
    { stroke: "red" }, { crop: { x: -1, y: 50, zoom: 1 } }, { crop: { x: 50, y: 50, zoom: 0 } },
    { crop: { x: 50, y: 50, zoom: Infinity } }, { crop: {} },
    ...[{ fit: "hidden" }, { writingMode: "sideways" }, { lineHeight: 0 }, { letterSpacing: Infinity }].map(style => ({ style: { ...defaultTextStyle, ...style } })),
  ]) assert.throws(() => parseLayout({ parts: [{ ...part, ...patch }] }), JSON.stringify(patch));
  assert.deepEqual(parseLayout({ parts: [part] }), { parts: [part] });
});
