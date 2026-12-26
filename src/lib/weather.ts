import type { WeatherReading } from "./primus";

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

export function formatTemp(celsius: number, unit: "C" | "F"): string {
  const value = unit === "C" ? celsius : cToF(celsius);
  return `${value.toFixed(1)}°${unit}`;
}

export function formatObservedAt(iso: string): string {
  if (!iso) return "—";
  const match = iso.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : iso;
}
