import { useCallback, useEffect, useRef, useState } from "react";
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  MapPin,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Thermometer,
  Wind,
} from "lucide-react";
import {
  ApiError,
  fetchPrimusStatus,
  fetchSky,
  listCities,
  type PrimusStatus,
  type SkyAttestation,
} from "./lib/primus";
import {
  adviceFor,
  formatObservedAt,
  formatTemp,
  weatherKind,
  weatherLabel,
  type WeatherKind,
} from "./lib/weather";

const CITIES = listCities();

function WeatherIcon({ kind, isDay, size }: { kind: WeatherKind; isDay: boolean; size: number }) {
  const common = { size, strokeWidth: 1.6, "aria-hidden": true } as const;
  switch (kind) {
    case "clear":
      return isDay ? <Sun {...common} /> : <Moon {...common} />;
    case "partly":
      return <CloudSun {...common} />;
    case "fog":
      return <CloudFog {...common} />;
    case "drizzle":
      return <CloudDrizzle {...common} />;
    case "rain":
      return <CloudRain {...common} />;
    case "snow":
      return <CloudSnow {...common} />;
    case "storm":
      return <CloudLightning {...common} />;
    default:
      return <Cloud {...common} />;
  }
}

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export default function App() {
  const [cityId, setCityId] = useState("dhaka");
  const [data, setData] = useState<SkyAttestation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<PrimusStatus | null>(null);
  const [unit, setUnit] = useState<"C" | "F">("C");
  const requestId = useRef(0);

  useEffect(() => {
    fetchPrimusStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const load = useCallback(async (id: string, fresh: boolean) => {
    const ticket = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSky(id, fresh);
      if (ticket === requestId.current) setData(next);
    } catch (err) {
      if (ticket === requestId.current) {
        setError(err instanceof ApiError ? err.message : "Could not reach the attestor.");
      }
    } finally {
      if (ticket === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(cityId, false);
  }, [cityId, load]);

  const attested = data?.verification?.valid === true;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Sun size={18} />
          </span>
          <div>
            <h1>Skyline</h1>
            <p>Attested weather oracle</p>
          </div>
        </div>
        <div className="topbar-right">
          <button
            type="button"
            className="unit-toggle"
            onClick={() => setUnit((prev) => (prev === "C" ? "F" : "C"))}
            aria-label="Toggle temperature unit"
            title="Toggle Celsius / Fahrenheit"
          >
            °{unit === "C" ? "C" : "F"}
          </button>
          <span className="primus-pill" title={status?.fallbackReason ?? "Primus zkTLS"}>
            <ShieldCheck size={14} aria-hidden="true" />
            {status?.networkConfigured && !status.fallbackReason
              ? "Primus Network"
              : "Primus zkTLS · demo attestor"}
          </span>
        </div>
      </header>

      <main className="main">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow">Primus zkTLS weather oracle</p>
            <h2 id="hero-title">Weather you can verify.</h2>
            <p className="lede">
              Pick a city and Skyline asks its attestor to fetch the live forecast, then signs the
              exact fields it revealed. No one — not even this app — can quietly change the
              numbers afterwards.
            </p>
          </div>
          <div className="city-list" role="group" aria-label="Cities">
            {CITIES.map((city) => (
              <button
                key={city.id}
                type="button"
                className={`city-chip${city.id === cityId ? " is-active" : ""}`}
                onClick={() => setCityId(city.id)}
                aria-pressed={city.id === cityId}
              >
                {city.name}
              </button>
            ))}
          </div>
        </section>

        <section className="panel" aria-live="polite">
          {loading && !data && (
            <div className="state">
              <span className="spinner" aria-hidden="true" />
              <p>Attesting {CITIES.find((c) => c.id === cityId)?.name ?? "city"} weather…</p>
            </div>
          )}

          {error && (
            <div className="state state-error" role="alert">
              <p className="state-title">Could not attest this reading</p>
              <p className="state-detail">{error}</p>
              <button type="button" className="btn" onClick={() => void load(cityId, true)}>
                Try again
              </button>
            </div>
          )}

          {data && !error && (
            <>
              <div className="reading-head">
                <div className="place">
                  <MapPin size={16} aria-hidden="true" />
                  <span>
                    {data.city.name}, {data.city.country}
                  </span>
                </div>
                <div className="reading-actions">
                  <span className="observed">Observed {formatObservedAt(data.reading.observedAt)} local</span>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => void load(cityId, true)}
                    disabled={loading}
                  >
                    <RefreshCw size={14} className={loading ? "spin" : ""} aria-hidden="true" />
                    Fresh attestation
                  </button>
                </div>
              </div>

              <div className="reading-main">
                <div className="temp-block">
                  <span className="temp-icon">
                    <WeatherIcon
                      kind={weatherKind(data.reading.weatherCode)}
                      isDay={data.reading.isDay}
                      size={64}
                    />
                  </span>
                  <div>
                    <div className="temp-value">{formatTemp(data.reading.temperatureC, unit)}</div>
                    <div className="temp-label">{weatherLabel(data.reading.weatherCode)}</div>
                    <div className="temp-sub">
                      Feels like {formatTemp(data.reading.apparentC, unit)} ·{" "}
                      {data.reading.isDay ? "Daytime" : "Night"}
                    </div>
                  </div>
                </div>

                <div className="stat-grid">
                  <div className="stat">
                    <Droplets size={16} aria-hidden="true" />
                    <span className="stat-label">Humidity</span>
                    <span className="stat-value">{data.reading.humidity}%</span>
                  </div>
                  <div className="stat">
                    <Wind size={16} aria-hidden="true" />
                    <span className="stat-label">Wind</span>
                    <span className="stat-value">{data.reading.windKph.toFixed(1)} km/h</span>
                  </div>
                  <div className="stat">
                    <Thermometer size={16} aria-hidden="true" />
                    <span className="stat-label">Weather code</span>
                    <span className="stat-value">{data.reading.weatherCode}</span>
                  </div>
                </div>
              </div>

              <p className="advice">{adviceFor(data.reading)}</p>

              <div className="proof">
                <div className="proof-head">
                  <span className={`seal${attested ? " is-valid" : ""}`}>
                    <ShieldCheck size={15} aria-hidden="true" />
                    {attested ? "Verified by Primus zkTLS" : "Verification failed"}
                  </span>
                  <span className="mode-tag" title={data.modeLabel}>
                    {data.mode === "primus-network" ? "Primus Network" : "Local demo attestor"}
                  </span>
                </div>
                <dl className="proof-grid">
                  <div>
                    <dt>Attestor</dt>
                    <dd title={data.attestorAddress}>{shortAddress(data.attestorAddress)}</dd>
                  </div>
                  <div>
                    <dt>Attested at</dt>
                    <dd>{new Date(data.attestation.timestamp).toLocaleTimeString()}</dd>
                  </div>
                  <div>
                    <dt>Source</dt>
                    <dd title={data.attestation.request.url}>api.open-meteo.com</dd>
                  </div>
                  <div>
                    <dt>Mode</dt>
                    <dd title={data.fallbackReason ?? data.modeLabel}>
                      {data.mode === "primus-network" ? "Network" : "Demo"}
                    </dd>
                  </div>
                </dl>
                <details className="proof-details">
                  <summary>Inspect the signed fields</summary>
                  <pre>{JSON.stringify(JSON.parse(data.attestation.data), null, 2)}</pre>
                </details>
              </div>
            </>
          )}
        </section>

        <footer className="footnote">
          <span>
            Readings are fetched from Open-Meteo and sealed by the Primus zkTLS attestor on this
            server.
          </span>
          <span>
            Developer: <strong>Hasinur</strong> · X:{" "}
            <a href="https://x.com/hasinur1995" target="_blank" rel="noreferrer noopener">
              @hasinur1995
            </a>{" "}
            · GitHub:{" "}
            <a href="https://github.com/hrk1415" target="_blank" rel="noreferrer noopener">
              github.com/hrk1415
            </a>
            {data ? ` · Cached ${new Date(data.cachedAt).toLocaleTimeString()}` : ""}
          </span>
        </footer>
      </main>
    </div>
  );
}
