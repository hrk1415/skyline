/** Pure Node.js HTTP handler for Skyline's Primus zkTLS API. Mounted on `/api`.
 *
 * Endpoints:
 *   GET /api/primus/status                 -> attestor mode & configuration
 *   GET /api/primus/sky?city=<id>&fresh=1  -> attested current weather for a city
 *
 * Attestations are created and verified server-side; the browser displays the
 * verified reading and its proof.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  AttestorError,
  createPrimusServiceFromEnv,
  PrimusService,
  type AttestOutcome,
} from "./primus";
import { buildOnchainCalldata } from "./onchain";

export interface City {
  id: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
}

export const CITIES: City[] = [
  { id: "dhaka", name: "Dhaka", country: "Bangladesh", lat: 23.8103, lon: 90.4125 },
  { id: "london", name: "London", country: "United Kingdom", lat: 51.5072, lon: -0.1276 },
  { id: "tokyo", name: "Tokyo", country: "Japan", lat: 35.6762, lon: 139.6503 },
  { id: "newyork", name: "New York", country: "United States", lat: 40.7128, lon: -74.006 },
  { id: "sydney", name: "Sydney", country: "Australia", lat: -33.8688, lon: 151.2093 },
  { id: "reykjavik", name: "Reykjavik", country: "Iceland", lat: 64.1466, lon: -21.9426 },
  { id: "cairo", name: "Cairo", country: "Egypt", lat: 30.0444, lon: 31.2357 },
  { id: "singapore", name: "Singapore", country: "Singapore", lat: 1.3521, lon: 103.8198 },
  { id: "paris", name: "Paris", country: "France", lat: 48.8566, lon: 2.3522 },
  { id: "saopaulo", name: "Sao Paulo", country: "Brazil", lat: -23.5505, lon: -46.6333 },
];

export function findCity(id: string): City | undefined {
  return CITIES.find((city) => city.id === id);
}

export const DEFAULT_CITY = "dhaka";
export const CACHE_TTL_MS = 10 * 60 * 1000;

export interface WeatherReading {
  temperatureC: number;
  apparentC: number;
  humidity: number;
  windKph: number;
  weatherCode: number;
  isDay: boolean;
  observedAt: string;
}

export function forecastUrlFor(city: City): string {
  const params = new URLSearchParams({
    latitude: String(city.lat),
    longitude: String(city.lon),
    current:
      "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day",
    timezone: "auto",
  });
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

export type WeatherKind =
  | "clear"
  | "partly"
  | "cloudy"
  | "fog"
  | "drizzle"
  | "rain"
  | "snow"
  | "storm";

export function weatherKind(code: number): WeatherKind {
  if (code === 0) return "clear";
  if (code === 1 || code === 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code >= 61 && code <= 67) return "rain";
  if (code >= 71 && code <= 77) return "snow";
  if (code >= 80 && code <= 82) return "rain";
  if (code === 85 || code === 86) return "snow";
  if (code >= 95) return "storm";
  return "cloudy";
}

export function weatherLabel(code: number): string {
  const table: Record<number, string> = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Drizzle",
    55: "Dense drizzle",
    57: "Freezing drizzle",
    61: "Light rain",
    63: "Rain",
    65: "Heavy rain",
    66: "Freezing rain",
    67: "Freezing rain",
    71: "Light snow",
    73: "Snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Rain showers",
    81: "Rain showers",
    82: "Violent showers",
    85: "Snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with hail",
    99: "Thunderstorm with hail",
  };
  return table[code] ?? "Unknown conditions";
}

export function cToF(celsius: number): number {
  return celsius * 1.8 + 32;
}

export function adviceFor(reading: WeatherReading): string {
  const kind = weatherKind(reading.weatherCode);
  if (kind === "storm") return "Stay indoors if you can — thunderstorms are overhead.";
  if (kind === "snow") return "Bundle up and watch your step on icy paths.";
  if (kind === "rain" || kind === "drizzle") return "Carry an umbrella before you head out.";
  if (reading.temperatureC >= 33) return "Hot one — hydrate and keep to the shade.";
  if (reading.temperatureC <= 5) return "Bitter cold — a warm coat is non-negotiable.";
  if (reading.temperatureC <= 14) return "Chilly — layer up before stepping out.";
  if (kind === "clear" && reading.isDay) return "Clear skies — a good day to be outside.";
  return "Mild and easy — a light layer should do.";
}

export interface SkyPayload {
  ok: true;
  city: City;
  reading: WeatherReading;
  attestation: unknown;
  verification: unknown;
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  cachedAt: string;
}

export interface PrimusApiHandlerOptions {
  primus?: PrimusService;
  /** Override the per-city upstream URL (tests point this at a loopback fixture). */
  forecastUrl?: (city: City) => string;
  now?: () => number;
  ttlMs?: number;
}

export interface PrimusApiHandler {
  (req: IncomingMessage, res: ServerResponse): Promise<void>;
  close(): Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(payload, "utf8")),
    "cache-control": "no-store",
  });
  res.end(payload);
}

export function createPrimusApiHandler(options: PrimusApiHandlerOptions = {}): PrimusApiHandler {
  const primus = options.primus ?? createPrimusServiceFromEnv("skyline");
  const forecastUrl = options.forecastUrl ?? forecastUrlFor;
  const now = options.now ?? (() => Date.now());
  const ttlMs = options.ttlMs ?? CACHE_TTL_MS;
  const cache = new Map<string, { expiresAt: number; payload: SkyPayload }>();

  async function attestOpenMeteo(city: City): Promise<AttestOutcome> {
    return primus.attest({
      request: { url: forecastUrl(city), method: "GET", headers: { accept: "application/json" } },
      resolves: [
        { keyName: "temperature", parseType: "json", parsePath: "$.current.temperature_2m" },
        { keyName: "apparent", parseType: "json", parsePath: "$.current.apparent_temperature" },
        { keyName: "humidity", parseType: "json", parsePath: "$.current.relative_humidity_2m" },
        { keyName: "wind", parseType: "json", parsePath: "$.current.wind_speed_10m" },
        { keyName: "weatherCode", parseType: "json", parsePath: "$.current.weather_code" },
        { keyName: "isDay", parseType: "json", parsePath: "$.current.is_day" },
        { keyName: "observedAt", parseType: "json", parsePath: "$.current.time" },
        { keyName: "timezone", parseType: "json", parsePath: "$.timezone" },
      ],
      conditions: [[{ field: "temperature", op: "!=", value: "" }]],
      recipient: "0x00000000000000000000000000000000000000aa",
      additionParams: { app: "skyline", purpose: "current-weather", city: city.id },
    });
  }

  async function attestMetNo(city: City): Promise<AttestOutcome> {
    const metUrl = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${city.lat}&lon=${city.lon}`;
    return primus.attest({
      request: {
        url: metUrl,
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": "SkylinePrimusDemo/1.0 (https://github.com/hrk1415/skyline)",
        },
      },
      resolves: [
        { keyName: "temperature", parseType: "json", parsePath: "$.properties.timeseries[0].data.instant.details.air_temperature" },
        { keyName: "humidity", parseType: "json", parsePath: "$.properties.timeseries[0].data.instant.details.relative_humidity" },
        { keyName: "windMs", parseType: "json", parsePath: "$.properties.timeseries[0].data.instant.details.wind_speed" },
        { keyName: "clouds", parseType: "json", parsePath: "$.properties.timeseries[0].data.instant.details.cloud_area_fraction" },
        { keyName: "observedAt", parseType: "json", parsePath: "$.properties.timeseries[0].time" },
      ],
      conditions: [[{ field: "temperature", op: "!=", value: "" }]],
      recipient: "0x00000000000000000000000000000000000000aa",
      additionParams: { app: "skyline", purpose: "current-weather-metno", city: city.id },
    });
  }

  async function buildSky(city: City, fresh: boolean): Promise<SkyPayload> {
    const cached = cache.get(city.id);
    if (!fresh && cached && cached.expiresAt > now()) return cached.payload;

    let outcome: AttestOutcome;
    let usedMetNo = false;
    try {
      outcome = await attestOpenMeteo(city);
    } catch (error) {
      if (cached) return cached.payload;
      if (!options.forecastUrl) {
        usedMetNo = true;
        outcome = await attestMetNo(city);
      } else {
        throw error;
      }
    }

    const parsed = (() => {
      try {
        return JSON.parse(String(outcome.attestation.data ?? "{}")) as Record<string, unknown>;
      } catch {
        return {} as Record<string, unknown>;
      }
    })();

    const tempC = Number(parsed.temperature ?? 0);
    const windKph = usedMetNo
      ? Math.round(Number(parsed.windMs ?? 0) * 3.6 * 10) / 10
      : Number(parsed.wind ?? 0);
    const clouds = Number(parsed.clouds ?? 50);
    const metNoCode = clouds < 20 ? 0 : clouds < 60 ? 2 : 3;
    const reading: WeatherReading = {
      temperatureC: tempC,
      apparentC: parsed.apparent !== undefined ? Number(parsed.apparent) : tempC,
      humidity: Number(parsed.humidity ?? 0),
      windKph,
      weatherCode: usedMetNo ? metNoCode : Number(parsed.weatherCode ?? 3),
      isDay: parsed.isDay !== undefined ? Number(parsed.isDay) === 1 : true,
      observedAt: String(parsed.observedAt ?? ""),
    };

    const payload: SkyPayload = {
      ok: true,
      city,
      reading,
      attestation: outcome.attestation,
      verification: outcome.verification,
      mode: outcome.mode,
      modeLabel: outcome.modeLabel,
      attestorAddress: outcome.attestorAddress,
      fallbackReason: outcome.fallbackReason,
      cachedAt: new Date(now()).toISOString(),
    };
    cache.set(city.id, { expiresAt: now() + ttlMs, payload });
    return payload;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;

    if (pathname === "/api/primus/status") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      sendJson(res, 200, primus.status());
      return;
    }

    if (pathname === "/api/primus/sky") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      const city = findCity(url.searchParams.get("city") ?? DEFAULT_CITY);
      if (!city) {
        sendJson(res, 404, {
          error: { code: "unknown_city", message: "Pick one of the cities Skyline covers." },
        });
        return;
      }
      try {
        const fresh = url.searchParams.get("fresh") === "1";
        const payload = await buildSky(city, fresh);
        sendJson(res, 200, payload);
      } catch (error) {
        const status = error instanceof AttestorError && error.code === "upstream_not_found" ? 404 : 502;
        sendJson(res, status, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "The weather attestation could not be created.",
          },
        });
      }
      return;
    }

    if (pathname === "/api/primus/insurance-calldata") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: { code: "method_not_allowed", message: "Use GET." } });
        return;
      }
      const city = findCity(url.searchParams.get("city") ?? DEFAULT_CITY);
      if (!city) {
        sendJson(res, 404, {
          error: { code: "unknown_city", message: "Pick one of the cities Skyline covers." },
        });
        return;
      }
      try {
        const fresh = url.searchParams.get("fresh") === "1";
        const skyPayload = await buildSky(city, fresh);
        const onchain = buildOnchainCalldata(
          skyPayload.attestation as AttestOutcome["attestation"],
          "SkylineWeatherInsurance",
          "contracts/SkylineWeatherInsurance.sol",
        );
        sendJson(res, 200, { ok: true, city: skyPayload.city, reading: skyPayload.reading, onchain });
      } catch (error) {
        const status = error instanceof AttestorError && error.code === "upstream_not_found" ? 404 : 502;
        sendJson(res, status, {
          error: {
            code: error instanceof AttestorError ? error.code : "attestation_failed",
            message: error instanceof Error ? error.message : "Could not encode insurance calldata.",
          },
        });
      }
      return;
    }

    sendJson(res, 404, { error: { code: "not_found", message: "Unknown Primus API endpoint." } });
  }

  return Object.assign(handle, {
    close: async () => {
      await primus.close();
    },
  });
}

export function createPrimusServer(options: PrimusApiHandlerOptions = {}): ReturnType<typeof createServer> {
  const handle = createPrimusApiHandler(options);
  return createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.writableEnded) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "internal_error", message: "Internal server error." } }));
      }
    });
  });
}
