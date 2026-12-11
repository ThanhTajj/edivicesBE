# Authentication deployment settings

Refresh tokens are sent only as an HttpOnly cookie. Configure these values in the backend environment:

- `FRONTEND_ORIGIN`: exact frontend origin(s), comma-separated when more than one is required. Local development defaults to `http://localhost:3000` and `http://127.0.0.1:3000`.
- `REFRESH_COOKIE_SAME_SITE`: optional `strict`, `lax`, or `none`. Local development defaults to `lax`; production defaults to `none` and enables `Secure`, for separate frontend/API sites. `SameSite=none` requires HTTPS.
- `ACCESS_TOKEN` and `REFRESH_TOKEN`: existing signing secrets; keep them private and configure them independently.

The refresh cookie is scoped to `/api/user`, expires after 365 days, and is stored server-side only as a SHA-256 hash with its expiry and revocation status. Access tokens expire after 15 minutes.

Sign-up, sign-in, refresh, and logout requests must include an `Origin` or `Referer` matching `FRONTEND_ORIGIN`. This check complements credentialed CORS and protects cookie-backed auth endpoints from cross-site requests.

Sign-in attempts are limited to 5 per normalized email/IP pair and 30 per IP in fixed 15-minute windows. The limiter uses bounded in-process memory, resets on process restart, and is not shared between instances. It uses the socket peer address and ignores `X-Forwarded-For`; `trust proxy` is intentionally not enabled because the deployed proxy chain is not verified. Behind a reverse proxy, users may share the proxy's address. Configure trusted client-IP handling and a shared store only after confirming the deployment topology; IP rotation and high-cardinality traffic can weaken these in-memory limits.
