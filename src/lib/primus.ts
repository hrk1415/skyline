/** Client-side access to Skyline's Primus zkTLS API.
 * All attestation creation and verification happens server-side.
 */

export interface City {
  id: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
}

export interface WeatherReading {
  temperatureC: number;
  apparentC: number;
  humidity: number;
  windKph: number;
  weatherCode: number;
  isDay: boolean;
  observedAt: string;
}

export interface PrimusStatus {
  scope: string;
  networkConfigured: boolean;
  strict: boolean;
  algoMode: "auto" | "native" | "wasm";
  localAttestorAddress: string;
  padoAddress: string;
  padoTestAddress: string;
  fallbackReason: string | null;
}

export interface SkyAttestation {
  ok: true;
  city: City;
  reading: WeatherReading;
  attestation: {
    data: string;
    timestamp: number;
    signatures: string[];
    request: { url: string; method: string };
    additionParams: string;
  };
  verification: { valid: boolean; signer?: string | null };
  mode: "primus-network" | "local";
  modeLabel: string;
  attestorAddress: string;
  fallbackReason: string | null;
  cachedAt: string;
}

const CITIES: City[] = [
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

export function listCities(): City[] {
  return CITIES;
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(pathname: string): Promise<T> {
  const response = await fetch(pathname, { headers: { Accept: "application/json" } });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // handled below
  }
  if (!response.ok) {
    const record = (body && typeof body === "object" ? body : {}) as {
      error?: { code?: string; message?: string };
    };
    throw new ApiError(
      response.status,
      record.error?.code ?? "request_failed",
      record.error?.message ?? `Request failed with HTTP ${response.status}`,
    );
  }
  return body as T;
}

export function fetchPrimusStatus(): Promise<PrimusStatus> {
  return requestJson<PrimusStatus>("/api/primus/status");
}

export function fetchSky(city: string, fresh = false): Promise<SkyAttestation> {
  const query = new URLSearchParams({ city });
  if (fresh) query.set("fresh", "1");
  return requestJson<SkyAttestation>(`/api/primus/sky?${query.toString()}`);
}
