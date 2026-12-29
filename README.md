# NILESH AI Fund Manager

## Round 220 dashboard metadata correction

- Aligns the hosted dashboard's visible release label and feed-status explanation with the current Groww/Upstox read-only integration.
- Clarifies that the hosted URL is required for backend access; a standalone local HTML copy cannot reach the hosted backend.
- Paper journal remains browser-local, provider data must pass freshness/verification checks, and live broker order routing remains disabled.


Mobile-first NIFTY options paper-trading dashboard.

## Round 217 release notes

- Dashboard feed-claim safety checks, health endpoint, PWA manifest, and package metadata identify the Round 217 paper-only build.
- Groww's read-only snapshot assembler and six-contract option coverage are connected to the browser paper engine through an explicit dashboard action.
- New paper entries still require a separate user approval click; live broker orders and strategy authorization remain disabled.
- Live-feed availability still depends on successful Groww authentication and an active Live Data entitlement. The 30-session paper validation is not complete.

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
- The combined six-contract snapshot is now connected to the browser paper engine through the Round 204 endpoint; durable per-user journal storage and the full 30-session paper validation remain outstanding.

## Safety status

- Live broker orders: **DISABLED**
- Strategy authorization: **DISABLED**
- Quote and chain responses: **read-only / review-only**
- Missing credentials, missing paid entitlement, stale quote, invalid spread or provider error: **fail closed / WAIT**

See Groww's official API documentation for current plan, authentication and live-data requirements: https://groww.in/trade-api/docs/curl


### Groww readiness diagnostics

The dashboard status check distinguishes missing credentials, an API-key approval/token-exchange failure, and a directly supplied access token that is present but not yet provider-verified. A direct access token is not labelled authenticated merely because an environment variable exists; the first authorized read-only quote request must succeed. API-key/secret mode performs the approval token exchange during the status check and reports only a safe status code, never credentials or provider response secrets. Live-data entitlement remains a separate prerequisite. Strategy authorization and broker order routing remain disabled.


### AI snapshot readiness

The **Check AI Snapshot Readiness** control reports required fields and provider prerequisites. The Round 204 **Run AI Snapshot + Decision** action now requests the combined endpoint, which uses historical candles for underlying indicators, instrument reference data for lot size, and per-contract quotes for bid/ask and exchange timestamps. It passes only a fresh, fully validated 3 CE + 3 PE snapshot to the browser paper engine. Missing authentication, missing Live Data entitlement, stale data or incomplete fields still produce WAIT. Strategy authorization and broker order routing remain disabled.


## Round 204 paper-engine snapshot integration

- Added a combined read-only endpoint: `POST /api/groww/nifty-paper-snapshot`.
- It assembles the verified NIFTY underlying indicators and historical-candle indicators, then combines them with exactly 3 CE + 3 PE timestamped option quotes.
- The adapter validates contract identity, expiry, lot size, bid/ask, Greeks, quote freshness and unique symbols. The combined snapshot timestamp is the oldest exchange/provider timestamp among all seven inputs.
- The dashboard's **Run AI Snapshot + Decision** control passes an accepted snapshot to the existing browser paper engine only after the user clicks it. New paper entries still require the separate on-screen approval action; no broker order is sent.
- Missing Groww authentication, missing Live Data entitlement, stale or incomplete data, and invalid contracts fail closed to WAIT.
- Strategy authorization remains disabled, live order routing remains disabled, and the 30-session paper validation is not complete.


Round 204 additionally displays a fresh BUY CE / BUY PE / WAIT analysis signal while the paper-entry toggle is paused. Paused mode never prepares a proposal or opens a paper position. New entries still require the paper engine to be enabled and a separate approval click.


## Round 218 offline availability hardening

- The hosted dashboard registers `/sw.js` on HTTPS origins.
- The service worker caches only the app shell (dashboard HTML, manifest and app icon) so the interface can reopen when the network is temporarily unavailable or the Free web service is waking.
- API routes are explicitly excluded from caching. A cached shell does **not** mean live quotes, authentication, or broker APIs are available offline.
- The service worker script is served with `no-cache` so fixes can be checked on the next visit.
- The paper journal remains browser-local and should be exported regularly. Do not treat browser storage as a permanent backup.
- Live broker orders and strategy authorization remain disabled.
