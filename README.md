# NILESH AI Fund Manager

Mobile-first NIFTY options paper-trading dashboard.

## Round 198 release notes

- Dashboard, health endpoint, PWA manifest, package metadata and CI artifact are aligned to Round 198.
- The paper-risk utility rejects malformed risk limits and invalid daily counters; regression tests cover those fail-closed cases.
- The risk utility is a tested calculation/gating module, not yet wired to a verified live-feed snapshot. The backend snapshot assembler and real-data paper-signal validation remain outstanding.
- Live broker orders and strategy authorization remain disabled. Do not treat this build as ready for live trading.

## Backend readiness and secure Groww setup

The backend includes read-only endpoints for Groww status, NIFTY underlying quote preflight, option LTP/quote and option-chain snapshots. **Order routing is hard-disabled.** These endpoints do not generate BUY/SELL signals and are not an automated trading system.

### Required server environment

Set these only in your trusted backend host's secret/environment settings. Never put credentials in the browser, ZIP, GitHub source, or chat.

- `GROWW_ACCESS_TOKEN`: optional direct access token (expires daily at 6:00 AM).
- `GROWW_API_KEY` and `GROWW_API_SECRET`: alternatively, store the API key and secret here. The backend exchanges them for an access token using Groww's approval flow and caches it until shortly before expiry. Groww's daily approval requirement still applies; approve the key in Groww Cloud when prompted. Never paste these values into chat.
- `GROWW_LIVE_DATA_ENTITLED`: set to `true` only after the Groww account actually has an active plan that includes Live Data.
- `APP_ORIGIN`: exact HTTPS origin of the deployed dashboard, e.g. `https://your-dashboard.example`. Multiple origins may be comma-separated.
- `PORT`: optional; defaults to 3000.

The free API trial does not include live quotes, LTP, OHLC or option-chain live data. The backend intentionally returns WAIT until both an access token and confirmed live-data entitlement are configured. Access tokens expire daily at 6:00 AM; refresh/rotate the token according to Groww's current authentication flow.

### Dashboard connection

1. Deploy this Node.js server on the trusted HTTPS host (the current Render service).
2. In Render, open the service's Environment settings and set the exact variable names listed above. If using an Environment Group, confirm that the group is linked to this service and that the service has redeployed after changes.
3. Do not add API credentials to the dashboard, browser storage, GitHub, ZIP files, or chat. The dashboard automatically calls `/api/groww/status` on page load and displays whether server credentials are detected and whether Live Data entitlement is enabled. The **Read NIFTY Index** button checks a read-only NIFTY CASH quote before option-specific tests.
4. After a successful status check, load NIFTY expiries, choose CE or PE, find the ATM contract, and request a read-only quote. A token alone does not activate market data if Groww has not approved API access or the account lacks Live Data entitlement.
5. If the dashboard says `ORIGIN_NOT_ALLOWED`, check that the Render dashboard and API are served from this same origin; do not put a secret or token into `APP_ORIGIN`.
6. Treat every response as review-only. Strategy authorization and broker order routing remain disabled.

A local ZIP opened directly as a static HTML file cannot host this backend. The server must be running on a server/hosting platform for the browser dashboard to reach it.

### Paper journal sync

- The browser's local journal is the only active paper-journal store in this release.
- Export JSON backups regularly and keep them outside the browser; clearing browser data or changing devices may otherwise lose local records.
- Both `GET` and `POST /api/paper/journal` currently return `503 PAPER_SYNC_DISABLED_AUTH_REQUIRED`. The server does not return, accept, or persist journal records.
- Server-side sync is intentionally unavailable until login, per-user authorization, ownership checks, and account isolation are implemented and tested.
- Do not connect a shared durable database to this endpoint before those protections exist. Live trading remains disabled.


## Round 201 option coverage endpoint

- `POST /api/groww/nifty-option-coverage` accepts an expiry date and retrieves Groww's documented full NIFTY option chain.
- It selects the three nearest eligible strikes on each side (3 CE + 3 PE), matches each trading symbol to the official instrument CSV, then requests a separate live quote for each contract.
- Each normalized row includes bid, ask, LTP, volume, OI, OI day change, IV, delta, theta, lot size and the provider's last-trade timestamp.
- The service rejects incomplete coverage, missing provider timestamps, invalid instrument references, stale quotes, crossed/wide spreads and mixed expiry/lot-size data.
- The endpoint is read-only diagnostics. It does not create paper entries, authorize a strategy, or place broker orders.
- The browser panel's **Check 3 CE + 3 PE Coverage** button calls this endpoint and displays the exact response. It requires Groww authentication and active Live Data entitlement.
- Paper-engine lifecycle integration, durable per-user journal storage and the full 30-session paper validation remain outstanding.

## Safety status

- Live broker orders: **DISABLED**
- Strategy authorization: **DISABLED**
- Quote and chain responses: **read-only / review-only**
- Missing credentials, missing paid entitlement, stale quote, invalid spread or provider error: **fail closed / WAIT**

See Groww's official API documentation for current plan, authentication and live-data requirements: https://groww.in/trade-api/docs/curl


### Groww readiness diagnostics

The dashboard status check distinguishes missing credentials, an API-key approval/token-exchange failure, and a directly supplied access token that is present but not yet provider-verified. A direct access token is not labelled authenticated merely because an environment variable exists; the first authorized read-only quote request must succeed. API-key/secret mode performs the approval token exchange during the status check and reports only a safe status code, never credentials or provider response secrets. Live-data entitlement remains a separate prerequisite. Strategy authorization and broker order routing remain disabled.


### AI snapshot readiness

The dashboard's **Check AI Snapshot Readiness** control reports the exact fields required by the strict paper engine and the provider endpoints that can supply them. It deliberately reports WAIT: the current backend does not yet assemble the complete normalized snapshot. Groww's option-chain response supplies LTP, OI, volume and Greeks, while per-contract quotes are needed for bid/ask and provider trade timestamps; historical candles are needed to calculate underlying indicators; current instrument reference data is needed for lot size. The capability report is diagnostic only and never sets strategy eligibility or enables broker orders.


## Round 202 paper-engine snapshot integration

- Added a combined read-only endpoint: `POST /api/groww/nifty-paper-snapshot`.
- It assembles the verified NIFTY underlying indicators and historical-candle indicators, then combines them with exactly 3 CE + 3 PE timestamped option quotes.
- The adapter validates contract identity, expiry, lot size, bid/ask, Greeks, quote freshness and unique symbols. The combined snapshot timestamp is the oldest exchange/provider timestamp among all seven inputs.
- The dashboard's **Run AI Snapshot + Decision** control passes an accepted snapshot to the existing browser paper engine only after the user clicks it. New paper entries still require the separate on-screen approval action; no broker order is sent.
- Missing Groww authentication, missing Live Data entitlement, stale or incomplete data, and invalid contracts fail closed to WAIT.
- Strategy authorization remains disabled, live order routing remains disabled, and the 30-session paper validation is not complete.
