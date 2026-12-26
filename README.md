# Skyline

An attested weather oracle. Pick one of ten cities and Skyline asks its server-side **Primus zkTLS** attestor to fetch the live Open-Meteo forecast, then signs the exact temperature, humidity, wind, weather code and observation time that the API returned. The card shows the reading in °C or °F plus the proof, signer and source request — anyone can re-verify the snapshot later.

Local demo attestor works out of the box (no keys). Real Primus Network mode activates when `PRIMUS_APP_ID` + `PRIMUS_APP_SECRET` are configured.

## Run it

```bash
npm install
npm run dev        # http://localhost:5184 (Vite + /api mounted)
```

```bash
npm test           # 8 unit tests (helpers + API handler against a loopback fixture)
npm run build      # tsc --noEmit && vite build -> dist/
npm start          # tsx server/serve.ts: built dist + API on :5184 (override with PORT)
npm run preview    # Vite preview of dist on :5184
```

## How it works

- **Ten cities** (`dhaka`, `london`, `tokyo`, `newyork`, `sydney`, `reykjavik`, `cairo`, `singapore`, `paris`, `saopaulo`) with fixed coordinates; Dhaka is the default. Unknown ids are rejected with `404 unknown_city` before any upstream call.
- **Upstream request**: `GET https://api.open-meteo.com/v1/forecast?latitude=…&longitude=…&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day&timezone=auto`.
- **Cache**: attested readings are cached per city for 10 minutes. `?fresh=1` bypasses the cache and creates a new attestation (new timestamp/signature).
- **Derived UI helpers** (`src/lib/weather.ts`): WMO weather-code → kind/label/icon, Celsius ↔ Fahrenheit, local observation-time formatting, and a short piece of advice based on conditions.
- **Proof panel**: shows the attestor address, signed-at time, source URL, mode (local demo vs Primus Network) and the decoded signed JSON fields. The top pill also reflects the attestor mode reported by `/api/primus/status`.

## Primus zkTLS

| Endpoint | Purpose |
| --- | --- |
| `GET /api/primus/status` | Attestor scope, configured mode, strict flag, PADO addresses, fallback reason. |
| `GET /api/primus/sky?city=<id>&fresh=1` | Attested current weather for a city (`city` defaults to `dhaka`). |

**Signed fields** (JSONPath resolves against the Open-Meteo response): `temperature` ← `$.current.temperature_2m`, `apparent` ← `$.current.apparent_temperature`, `humidity` ← `$.current.relative_humidity_2m`, `wind` ← `$.current.wind_speed_10m`, `weatherCode` ← `$.current.weather_code`, `isDay` ← `$.current.is_day`, `observedAt` ← `$.current.time`, `timezone` ← `$.timezone`. Condition: `temperature != ""`. `additionParams`: `{ app: "skyline", purpose: "current-weather", city }`.

**Response shape**: `{ ok, city, reading: { temperatureC, apparentC, humidity, windKph, weatherCode, isDay, observedAt }, attestation, verification, mode, modeLabel, attestorAddress, fallbackReason, cachedAt }`. `404 unknown_city` for city ids outside the list; upstream missing → `404 upstream_not_found`; other upstream/attestation failures → `502` with the attestor error code.

### Attestor modes

| Mode | When | Signer |
| --- | --- | --- |
| `local` | Default — no Primus credentials | Deterministic demo key derived from `keccak256("primus-local-demo-attestor:v1:skyline")`; performs the real HTTPS fetch, JSONPath extraction and verification. |
| `primus-network` | `PRIMUS_APP_ID` + `PRIMUS_APP_SECRET` set | Real `@primuslabs/zktls-core-sdk`; signed by the PADO attestor address. |

Environment variables read by `createPrimusServiceFromEnv("skyline")`:

| Variable | Meaning |
| --- | --- |
| `PRIMUS_APP_ID`, `PRIMUS_APP_SECRET` | Primus Network credentials; both required for network mode. |
| `PRIMUS_STRICT=1` | Disable fallback to the local attestor (network errors become HTTP 502). |
| `PRIMUS_ALGO_MODE` | `wasm` (default), `native` or `auto` for the SDK prover. |
| `PRIMUS_TIMEOUT_MS` | Attestation timeout in milliseconds (SDK default otherwise). |
| `PRIMUS_LOCAL_PRIVATE_KEY` | Optional EVM key for the local demo attestor (hex, with or without `0x`). |

Without credentials (or on a network-mode failure when not strict) the handler falls back to the local attestor, reports the reason in `fallbackReason`, and the UI labels the signer as **Local demo attestor**. Both modes use the same signature verification path (`verification.valid`, `signer`, `signerKind`).

## Project layout

```
server/
  primus.ts      Primus-format core: local + network attestors, ECDSA signing, verification
  api.ts         /api/primus/* handler (Open-Meteo attestation, cache, errors)
  serve.ts       production server: dist/ + API on PORT (default 5184)
src/
  lib/primus.ts  typed client for /api/primus/status and /api/primus/sky
  lib/weather.ts WMO codes, temp conversion, advice, time formatting, city list
  App.tsx        city picker, reading card, unit toggle, proof panel
  styles.css     dark sky-blue / gold aesthetic
tests/
  api.test.ts    helper tests + handler tests against a loopback Open-Meteo fixture
```

Source data: [Open-Meteo](https://open-meteo.com/) free forecast API (no key required). UI config lives in `src/lib/primus.ts`; there is no client-side persistence.
