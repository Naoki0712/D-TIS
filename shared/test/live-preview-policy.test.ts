import test from "node:test";
import assert from "node:assert/strict";
import { PreviewCadence, PreviewDemand, previewDimensions, PREVIEW_WATCH_TTL_MS, PREVIEW_MAX_VIEWERS,
  PREVIEW_FRAME_INTERVAL_MS, PREVIEW_MAX_JPEG_LENGTH } from "../live-preview-policy";

test("effect restarts and repeated watches cannot bypass an in-flight capture or its cooldown", () => {
  const cadence = new PreviewCadence();
  assert.equal(cadence.beginCapture(0), true);
  assert.equal(cadence.reserveSend(100), true);
  // A replacement effect shares the same lock, including during a slow send.
  assert.equal(cadence.beginCapture(6000), false);
  cadence.finishCapture(6000);
  assert.equal(cadence.beginCapture(10999), false);
  assert.equal(cadence.beginCapture(11000), true);
});

test("the send boundary retains its budget on retries and does not depend on wall-clock dates", () => {
  const cadence = new PreviewCadence();
  assert.equal(cadence.reserveSend(0), true);
  assert.equal(cadence.reserveSend(1000), false);
  assert.equal(cadence.reserveSend(3000), false);
  assert.equal(cadence.reserveSend(4999), false);
  assert.equal(cadence.reserveSend(5000), true);
  assert.equal(cadence.reserveSend(6000), false);
  assert.equal(cadence.reserveSend(10000), true);
});

test("cancelled captures release the lock without opening an immediate retry loop", () => {
  const cadence = new PreviewCadence();
  assert.equal(cadence.beginCapture(0), true);
  cadence.finishCapture(400);
  assert.equal(cadence.beginCapture(5399), false);
  assert.equal(cadence.beginCapture(5400), true);
  assert.equal(cadence.reserveSend(5500), true);
  cadence.finishCapture(5600);
  assert.equal(cadence.beginCapture(10600), true);
});

test("no viewers means no image demand, including at time zero", () => {
  const demand = new PreviewDemand();
  assert.deepEqual(demand.activeViewers(0), []);
  assert.equal(demand.hasImageViewers(0), false);
  assert.equal(demand.needsInitialFrame(0), false);
  assert.equal(demand.watch("a", "image", 0), true);
  assert.equal(demand.hasImageViewers(0), true);
});

test("watch heartbeats renew a lease without forcing unchanged frames", () => {
  const demand = new PreviewDemand();
  demand.watch("a", "image", 0);
  demand.frameSent(demand.frameRequestVersion(0));
  assert.equal(demand.needsInitialFrame(1), false);
  assert.equal(demand.watch("a", "image", PREVIEW_WATCH_TTL_MS - 1), false);
  assert.equal(demand.needsInitialFrame(PREVIEW_WATCH_TTL_MS), false);
  assert.equal(demand.hasImageViewers(PREVIEW_WATCH_TTL_MS), true);
  assert.equal(demand.hasImageViewers(PREVIEW_WATCH_TTL_MS * 2 - 1), false);
});

test("unwatch stops the last viewer immediately, with independent viewer leases", () => {
  const demand = new PreviewDemand();
  demand.watch("a", "image", 0);
  demand.watch("b", "image", 10);
  demand.unwatch("a");
  assert.equal(demand.hasImageViewers(11), true);
  assert.deepEqual(demand.activeViewers(11), ["b"]);
  demand.unwatch("b");
  assert.equal(demand.hasImageViewers(11), false);
  assert.equal(demand.needsInitialFrame(11), false);
});

test("expired and returning viewers each receive an initial frame", () => {
  const demand = new PreviewDemand();
  demand.watch("a", "image", 0);
  demand.frameSent(demand.frameRequestVersion(0));
  assert.equal(demand.hasImageViewers(PREVIEW_WATCH_TTL_MS), false);
  assert.equal(demand.watch("a", "image", PREVIEW_WATCH_TTL_MS), true);
  assert.equal(demand.needsInitialFrame(PREVIEW_WATCH_TTL_MS), true);
  demand.frameSent(demand.frameRequestVersion(PREVIEW_WATCH_TTL_MS));
  demand.unwatch("a");
  assert.equal(demand.watch("a", "image", PREVIEW_WATCH_TTL_MS + 1), true);
});

test("successful video suppresses image demand but other image viewers still receive frames", () => {
  const demand = new PreviewDemand();
  demand.watch("a", "image", 0);
  assert.equal(demand.watch("a", "video", 1), false);
  assert.equal(demand.hasImageViewers(1), false);
  assert.equal(demand.needsInitialFrame(1), false);
  assert.deepEqual(demand.activeViewers(1), ["a"]);
  assert.equal(demand.watch("b", "image", 2), true);
  assert.equal(demand.hasImageViewers(2), true);
  demand.unwatch("b");
  assert.equal(demand.hasImageViewers(3), false);
  assert.equal(demand.watch("a", "image", 4), true);
  assert.equal(demand.needsInitialFrame(4), true);
});

test("a viewer arriving during asynchronous capture retains its initial-frame request", () => {
  const demand = new PreviewDemand();
  demand.watch("a", "image", 0);
  const captureVersion = demand.frameRequestVersion(0);
  demand.watch("b", "image", 1);
  demand.frameSent(captureVersion);
  assert.equal(demand.needsInitialFrame(2), true);
  demand.frameSent(demand.frameRequestVersion(2));
  assert.equal(demand.needsInitialFrame(2), false);
});

test("viewer demand is bounded and expired slots can be reused", () => {
  const demand = new PreviewDemand();
  assert.equal(demand.watch("", "image", 0), false);
  assert.equal(demand.watch(" ", "image", 0), false);
  assert.equal(demand.watch("x".repeat(81), "image", 0), false);
  for (let i = 0; i < PREVIEW_MAX_VIEWERS; i++) assert.equal(demand.watch(`v${i}`, "image", 0), true);
  assert.equal(demand.watch("overflow", "image", 0), false);
  assert.equal(demand.activeViewers(0).length, PREVIEW_MAX_VIEWERS);
  assert.equal(demand.watch("overflow", "image", PREVIEW_WATCH_TTL_MS), true);
  assert.deepEqual(demand.activeViewers(PREVIEW_WATCH_TTL_MS), ["overflow"]);
});

test("landscape and portrait captures preserve aspect ratio and never upscale", () => {
  assert.deepEqual(previewDimensions(1920, 1080), { width: 800, height: 450 });
  assert.deepEqual(previewDimensions(1080, 1920), { width: 506, height: 900 });
  assert.deepEqual(previewDimensions(400, 600), { width: 400, height: 600 });
  assert.deepEqual(previewDimensions(1, 1), { width: 1, height: 1 });
  assert.throws(() => previewDimensions(0, 1080), RangeError);
  assert.throws(() => previewDimensions(1920, Number.NaN), RangeError);
  assert.throws(() => previewDimensions(Number.POSITIVE_INFINITY, 1080), RangeError);
});

test("the fallback frame budget is at most 64 KiB every five seconds", () => {
  assert.ok(PREVIEW_MAX_JPEG_LENGTH <= 65_536);
  assert.ok(PREVIEW_FRAME_INTERVAL_MS >= 5_000);
});
