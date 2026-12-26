import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  CITIES,
  adviceFor,
  cToF,
  createPrimusServer,
  findCity,
  weatherKind,
  weatherLabel,
  type City,
} from "../server/api";
import { PrimusService } from "../server/primus";

interface SkyResponse {
  ok: boolean;
  city: City;
  reading: {
    temperatureC: number;
    apparentC: number;
    humidity: number;
    windKph: number;
    weatherCode: number;
    isDay: boolean;
    observedAt: string;
  };
  attestation: {
    data: string;
    timestamp: number;
    signatures: string[];
    request: { url: string; method: string };
  };
  verification: { valid: boolean; signer: string | null; signerKind: string };
  mode: string;
  attestorAddress: string;
}

const FIXED_NOW = 1_767_268_800_000;
let clock = FIXED_NOW;
const now = () => clock;
const HITS = { count: 0 };

let fixture: Server;
let fixtureUrl: string;
let primus: PrimusService;
let api: Server;
let apiUrl: string;

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function shutdown(server: Server): Promise<void> {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function get(pathname: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${apiUrl}${pathname}`, { headers: { accept: "application/json" } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

beforeAll(async () => {
  fixture = createServer((req, res) => {
    HITS.count += 1;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const lat = Number(url.searchParams.get("latitude") ?? "0");
    const cold = lat > 40;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        latitude: lat,
        timezone: "UTC",
        current: {
          time: "2026-01-01T12:00",
          temperature_2m: cold ? 4.5 : 27.2,
          apparent_temperature: cold ? 1.8 : 29.0,
          relative_humidity_2m: 61,
          wind_speed_10m: 12.4,
          weather_code: cold ? 3 : 0,
          is_day: 1,
        },
      }),
    );
  });
  fixtureUrl = `${await listen(fixture)}/forecast`;
  primus = new PrimusService({ scope: "skyline-test", now });
  api = createPrimusServer({
    primus,
    forecastUrl: (city) => `${fixtureUrl}?latitude=${city.lat}&longitude=${city.lon}`,
    now,
  });
  apiUrl = await listen(api);
});

afterAll(async () => {
  await shutdown(api);
  await shutdown(fixture);
  await primus.close();
});

describe("skyline helpers", () => {
  it("covers the curated city list", () => {
    expect(CITIES.length).toBeGreaterThanOrEqual(8);
    expect(findCity("dhaka")?.country).toBe("Bangladesh");
    expect(findCity("atlantis")).toBeUndefined();
  });

  it("maps WMO weather codes to kinds and labels", () => {
    expect(weatherKind(0)).toBe("clear");
    expect(weatherKind(2)).toBe("partly");
    expect(weatherKind(45)).toBe("fog");
    expect(weatherKind(61)).toBe("rain");
    expect(weatherKind(75)).toBe("snow");
    expect(weatherKind(95)).toBe("storm");
    expect(weatherLabel(0)).toBe("Clear sky");
    expect(weatherLabel(999)).toBe("Unknown conditions");
  });

  it("converts Celsius to Fahrenheit and gives advice", () => {
    expect(cToF(0)).toBe(32);
    expect(cToF(100)).toBe(212);
    const advice = adviceFor({
      temperatureC: 27.2,
      apparentC: 29,
      humidity: 61,
      windKph: 12.4,
      weatherCode: 0,
      isDay: true,
      observedAt: "2026-01-01T12:00",
    });
    expect(advice).toMatch(/outside|umbrella|layer/i);
  });
});

describe("GET /api/primus/status", () => {
  it("reports the local fallback mode when no credentials are configured", async () => {
    const res = await get("/api/primus/status");
    expect(res.status).toBe(200);
    const body = res.body as { scope: string; networkConfigured: boolean; fallbackReason: string };
    expect(body.scope).toBe("skyline-test");
    expect(body.networkConfigured).toBe(false);
    expect(body.fallbackReason).toMatch(/PRIMUS_APP_ID/);
  });
});

describe("GET /api/primus/sky", () => {
  it("returns an attested reading whose signed data matches the fixture", async () => {
    HITS.count = 0;
    const res = await get("/api/primus/sky?city=dhaka");
    expect(res.status).toBe(200);
    const body = res.body as SkyResponse;
    expect(body.ok).toBe(true);
    expect(body.city.id).toBe("dhaka");
    expect(body.reading).toEqual({
      temperatureC: 27.2,
      apparentC: 29,
      humidity: 61,
      windKph: 12.4,
      weatherCode: 0,
      isDay: true,
      observedAt: "2026-01-01T12:00",
    });
    expect(body.mode).toBe("local");
    expect(body.verification.valid).toBe(true);
    expect(body.verification.signerKind).toBe("local");
    expect(body.attestation.request.url).toContain(`${fixtureUrl}?latitude=23.8103`);
    expect(body.attestation.signatures[0]).toMatch(/^0x[0-9a-f]{130}$/i);
    const signed = JSON.parse(body.attestation.data) as Record<string, unknown>;
    expect(signed.temperature).toBe(27.2);
    expect(signed.timezone).toBe("UTC");

    const verified = primus.verify(body.attestation as never);
    expect(verified.valid).toBe(true);
    expect(verified.signer).toBe(body.attestorAddress);
    expect(HITS.count).toBe(1);
  });

  it("serves the cached attestation inside the TTL and refreshes with fresh=1", async () => {
    const first = (await get("/api/primus/sky?city=london")).body as SkyResponse;
    const second = (await get("/api/primus/sky?city=london")).body as SkyResponse;
    expect(second.attestation.signatures[0]).toBe(first.attestation.signatures[0]);
    expect(first.reading.temperatureC).toBe(4.5);

    clock += 2500;
    const fresh = (await get("/api/primus/sky?city=london&fresh=1")).body as SkyResponse;
    expect(fresh.attestation.signatures[0]).not.toBe(first.attestation.signatures[0]);
    expect(fresh.verification.valid).toBe(true);
    expect(HITS.count).toBeGreaterThanOrEqual(3);
  });

  it("rejects unknown cities and wrong methods", async () => {
    const unknown = await get("/api/primus/sky?city=atlantis");
    expect(unknown.status).toBe(404);
    expect((unknown.body as { error: { code: string } }).error.code).toBe("unknown_city");

    const post = await fetch(`${apiUrl}/api/primus/sky?city=dhaka`, { method: "POST" });
    expect(post.status).toBe(405);
  });

  it("returns 404 JSON for unknown endpoints", async () => {
    const res = await get("/api/nope");
    expect(res.status).toBe(404);
    expect((res.body as { error: { code: string } }).error.code).toBe("not_found");
  });
});
