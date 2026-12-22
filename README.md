# NILESH AI Fund Manager

Mobile-first NIFTY options paper-trading dashboard.

## Round 193: read-only Groww live-data adapter

The backend now includes read-only endpoints for Groww status, LTP, quote and option-chain snapshots. **Order routing is hard-disabled.** These endpoints do not generate BUY/SELL signals and are not an automated trading system.

### Required server environment

Set these only in your trusted backend host's secret/environment settings. Never put credentials in the browser, ZIP, GitHub source, or chat.

- `GROWW_ACCESS_TOKEN`: optional direct access token (expires daily at 6:00 AM).
- `GROWW_API_KEY` and `GROWW_API_SECRET`: alternatively, store the API key and secret here. The backend exchanges them for an access token using Groww's approval flow and caches it until shortly before expiry. Groww's daily approval requirement still applies; approve the key in Groww Cloud when prompted. Never paste these values into chat.
- `GROWW_LIVE_DATA_ENTITLED`: set to `true` only after the Groww account actually has an active plan that includes Live Data.
- `APP_ORIGIN`: exact HTTPS origin of the deployed dashboard, e.g. `https://your-dashboard.example`. Multiple origins may be comma-separated.
- `PORT`: optional; defaults to 3000.

The free API trial does not include live quotes, LTP, OHLC or option-chain live data. The backend intentionally returns WAIT until both an access token and confirmed live-data entitlement are configured. Access tokens expire daily at 6:00 AM; refresh/rotate the token according to Groww's current authentication flow.

### Dashboard connection

1. Deploy this Node.js server on a trusted HTTPS host.
2. Configure the environment variables above in the host's secret settings.
3. Open the dashboard, enter the backend HTTPS URL in **Round 92 · Groww Quote Monitor**, save it, and check connection.
4. Test a valid NIFTY option symbol and expiry. Treat all responses as review-only; no trade signal or order is produced.

A local ZIP opened directly as a static HTML file cannot host this backend. The server must be running on a server/hosting platform for the browser dashboard to reach it.

### Paper journal sync

- `GET /api/paper/journal` returns the server's paper-only journal mirror.
- `POST /api/paper/journal` accepts only the `nilesh-paper-journal/v1` schema, unique paper-trade IDs, valid ISO dates, and a SHA-256 checksum.
- The server mirror is **in-memory and ephemeral**: it resets when the service restarts or redeploys. The browser's local journal remains the primary record; export JSON backups regularly. This endpoint is not a durable database.
- Both responses explicitly report `liveTradingAuthorized: false` and `orderRouting: DISABLED`.

## Safety status

- Live broker orders: **DISABLED**
- Strategy authorization: **DISABLED**
- Quote and chain responses: **read-only / review-only**
- Missing credentials, missing paid entitlement, stale quote, invalid spread or provider error: **fail closed / WAIT**

See Groww's official API documentation for current plan, authentication and live-data requirements: https://groww.in/trade-api/docs/curl
