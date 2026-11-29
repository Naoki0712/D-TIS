import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stationAsset, railwayAsset, unknownAsset } from "../../shared/assets";
import { railwayDefinitions } from "../../shared/railway";
import { stationAssetNumbers } from "../../shared/station-asset-numbers";

const assetsDirectory = fileURLToPath(new URL("../../assets/", import.meta.url));
const suppliedFiles = new Set(readdirSync(assetsDirectory, { recursive: true })
  .map(file => String(file).replaceAll(path.sep, "/")));

function assertSupplied(asset: string) {
  const relative = decodeURIComponent(asset.slice("/assets/".length));
  assert.ok(asset.startsWith("/assets/") && suppliedFiles.has(relative), `Missing asset (including filename case): ${asset}`);
}

test("all registered railway symbols and station numbers use existing assets with exact filename case", () => {
  assertSupplied(unknownAsset);
  let checked = 0;
  for (const [key, definition] of Object.entries(railwayDefinitions)) {
    const symbol = railwayAsset(key);
    if (definition.symbolFile === null) assert.equal(symbol, unknownAsset);
    else { assert.notEqual(symbol, unknownAsset, key); assertSupplied(symbol); }
    const prefix = key === "MarunouchiBranch" ? "Mb" : definition.symbol;
    const numbers = key === "Green" ? Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(2, "0")) : stationAssetNumbers[prefix] ?? [];
    for (const number of numbers) {
      const asset = stationAsset(`${prefix}${number}`, key === "Green" ? "odpt.Railway:YokohamaMunicipal.Green" : key);
      assert.notEqual(asset, unknownAsset, `${key}: ${prefix}${number}`);
      assertSupplied(asset); checked++;
    }
  }
  assert.ok(checked > 1000, "Cover all lines, not just the recently added ones");
});

test("every canonical supplied station image is reachable through the shared resolver", () => {
  let checked = 0;
  for (const file of suppliedFiles) {
    const match = /^([A-Za-z]+)-(\d{2}[A-Za-z]?)\.png$/.exec(path.posix.basename(file));
    if (!match || !file.startsWith("Station_Number/")) continue;
    const identity = file.includes("/Green_Line/") ? "odpt.Railway:YokohamaMunicipal.Green" : undefined;
    assert.equal(decodeURIComponent(stationAsset(`${match[1]}${match[2]}`, identity)), `/assets/${file}`);
    checked++;
  }
  assert.ok(checked > 1000);
});
const addedFolders = [
  "Station_Number/JR_East/Joban_Line_Local", "Station_Number/JR_East/Chuo-Sobu_Line_Local",
  "Station_Number/Toyo-Rapid_Line", "Station_Number/Saitama-Railway-Saitama-Stadium_Line",
  "Station_Number/Odawara_Line", "Station_Number/Odakyu_Electric_Railway/Enoshima_Line",
  "Station_Number/Odakyu_Electric_Railway/Tama_Line", "Station_Number/Keio_Line",
  "Station_Number/Keisei_Line", "Station_Number/Keikyu_Line", "Station_Number/Hokuso_Line",
];

test("every supplied new station-number image resolves to its exact shared asset path", () => {
  let checked = 0;
  for (const folder of addedFolders) {
    for (const file of readdirSync(path.join(assetsDirectory, folder))) {
      const match = /^([A-Za-z]+)-(\d{1,2}[A-Za-z]?)\.png$/.exec(file);
      if (!match) continue;
      assert.equal(stationAsset(`${match[1]}${match[2]}`), `/assets/${folder}/${file}`);
      checked++;
    }
  }
  assert.equal(checked, 415);
});

test("station code spelling, zero-number stations and Odawara variants retain the supplied filenames", () => {
  assert.equal(stationAsset(" jl-18 "), "/assets/Station_Number/JR_East/Joban_Line_Local/JL-18.png");
  assert.equal(stationAsset("JB 1"), "/assets/Station_Number/JR_East/Chuo-Sobu_Line_Local/JB-01.png");
  assert.equal(stationAsset("OE00"), "/assets/Station_Number/Odakyu_Electric_Railway/Enoshima_Line/OE-00.png");
  assert.equal(stationAsset("OT-00"), "/assets/Station_Number/Odakyu_Electric_Railway/Tama_Line/OT-00.png");
  assert.equal(stationAsset("KK0"), "/assets/Station_Number/Keikyu_Line/KK-00.png");
  assert.equal(stationAsset("OH47H"), "/assets/Station_Number/Odawara_Line/OH-47h.png");
  assert.equal(stationAsset("mb-03"), "/assets/Station_Number/Tokyo-Metro/Marunouchi_Line/Mb-03.png");
  for (const code of ["JL17", "SR18", "TR10", "KO54", "KK74", "OH47x", "KO999", "ST01"]) {
    assert.equal(stationAsset(code), unknownAsset, code);
  }
});

test("operator-qualified railway aliases preserve supplied line symbols and missing symbols stay safe", () => {
  const expected = new Map([
    ["odpt.Railway:ToyoRapid.ToyoRapid", "/assets/Station_Number/Toyo-Rapid_Line/TR.PNG"],
    ["odpt.Railway:Hokuso.Hokuso", "/assets/Station_Number/Hokuso_Line/HS.PNG"],
    ["odpt.Railway:Odakyu.Odawara", "/assets/Station_Number/Odawara_Line/OH.png"],
    ["odpt.Railway:Odakyu.Enoshima", "/assets/Station_Number/Odakyu_Electric_Railway/Enoshima_Line/OE.png"],
    ["odpt.Railway:Odakyu.Tama", "/assets/Station_Number/Odakyu_Electric_Railway/Tama_Line/OT.png"],
    ["odpt.Railway:Keisei.Main", "/assets/Station_Number/Keisei_Line/KS.png"],
    ["odpt.Railway:TokyoMetro.Ginza", "/assets/Station_Number/Tokyo-Metro/Ginza_Line/G.svg"],
  ]);
  for (const [railway, asset] of expected) {
    assert.equal(railwayAsset(railway), asset);
    const absolute = path.join(assetsDirectory, asset.slice("/assets/".length));
    assert.ok(readdirSync(path.dirname(absolute)).includes(path.basename(absolute)), "Filename case must match on Linux");
  }
  for (const railway of ["JR-East.JobanLocal", "JR-East.ChuoSobuLocal", "SaitamaRailway.SaitamaRailway", "Keio.Keio", "Keikyu.Main", "Sotetsu.Main"]) {
    assert.equal(railwayAsset(`odpt.Railway:${railway}`), unknownAsset, railway);
  }
  assert.equal(railwayAsset("odpt.Railway:TokyoMetro.Ginza", "G03"), "/assets/Station_Number/Tokyo-Metro/Ginza_Line/G.svg");
});

test("Ginza's complete supplied numbering is distinct from Yokohama Green's G codes", () => {
  const files = readdirSync(path.join(assetsDirectory, "Station_Number/Tokyo-Metro/Ginza_Line")).filter(file => file.startsWith("station_icon_"));
  assert.equal(files.length, 19);
  for (const file of files) {
    const code = file.match(/station_icon_(g-\d+)/)![1];
    assert.equal(decodeURI(stationAsset(code)), `/assets/Station_Number/Tokyo-Metro/Ginza_Line/${file}`);
  }
  assert.equal(stationAsset("G01", "odpt.Station:YokohamaMunicipal.Green.Nakayama"), "/assets/Station_Number/Yokohama_Municipal_Subway/Green_Line/G-01.png");
  assert.equal(stationAsset("G10", "odpt.Railway:YokohamaMunicipal.Green"), "/assets/Station_Number/Yokohama_Municipal_Subway/Green_Line/G-10.png");
  assert.equal(stationAsset("G11", "odpt.Railway:YokohamaMunicipal.Green"), unknownAsset);
  assert.equal(stationAsset("G20", "odpt.Railway:TokyoMetro.Ginza"), unknownAsset);
  const symbol = readFileSync(path.join(assetsDirectory, "Station_Number/Tokyo-Metro/Ginza_Line/G.svg"), "utf8");
  assert.match(symbol, /clip-path="url\(#round\)"/);
  assert.match(symbol, /data:image\/jpeg;base64,/);
});

test("known through-destination numbers without bitmap artwork have readable vector badges", () => {
  for (const code of ["SH01", "SH02", "SO18", "SO37", "SO52"]) {
    const badge = stationAsset(code);
    assert.ok(badge.startsWith("data:image/svg+xml,"), code);
    const svg = decodeURIComponent(badge.slice("data:image/svg+xml,".length));
    assert.ok(svg.includes(`>${code.slice(0, 2)}</text>`));
    assert.ok(svg.includes(`>${code.slice(2)}</text>`));
  }
  assert.equal(stationAsset("SH04"), unknownAsset);
  assert.equal(stationAsset("SO99"), unknownAsset);
});
