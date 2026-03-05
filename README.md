# Azure AD Group-Gated Express App

A Node.js / Express 5 web application that authenticates users via **Azure Active Directory** (OIDC / OAuth 2.0) and only grants access to members of a specific **Azure AD security group**. Everything security-sensitive — tokens, secrets, group checks — lives exclusively on the server. The browser never sees a token.

---

## Table of contents

1. [Architecture overview](#architecture-overview)
2. [Prerequisites](#prerequisites)
3. [Azure AD setup](#azure-ad-setup)
4. [Local development](#local-development)
5. [Environment variables reference](#environment-variables-reference)
6. [How authentication works](#how-authentication-works)
7. [API reference](#api-reference)
8. [Production deployment](#production-deployment)
   - [General hardening](#general-hardening)
   - [Deploy to Azure App Service](#deploy-to-azure-app-service)
   - [Deploy with Docker](#deploy-with-docker)
   - [Session store for production](#session-store-for-production)
9. [Troubleshooting](#troubleshooting)
10. [Security notes](#security-notes)

---

## Architecture overview

```
Browser (SPA)                  Express Server                  Azure AD / Graph
─────────────────              ───────────────────────         ──────────────────
GET /                    →     serve public/index.html
fetch /api/session        →     read session cookie       →    (no external call)
                         ←     { authenticated, user }

click "Sign in"          →     GET /auth/login
                         ←     302 → login.microsoftonline.com
                                                           →    user authenticates
GET /auth/callback?code  →     exchange code for tokens   →    token endpoint
                                POST /me/checkMemberGroups →    Graph API
                                [deny / create session]
                         ←     302 → / (or /auth/denied)

fetch /api/session        →     read session              →    (no external call)
                         ←     { authenticated: true, user: { name, email … } }
```

Key security properties:
- The **access token** is stored in the server session — the browser only holds a signed, HttpOnly session cookie.
- The **client secret** is read from an environment variable at startup; it never appears in responses.
- Group membership is verified **server-side** on every login via the Microsoft Graph API.

---

## Prerequisites

| Requirement | Version |
|-------------|---------|
| Node.js     | ≥ 18 LTS |
| npm         | ≥ 9 |
| Azure subscription | Any tier |
| Azure AD tenant | Any (work/school account) |

---

## Azure AD setup

### 1 — Create an App Registration

1. Go to [portal.azure.com](https://portal.azure.com) → **Azure Active Directory** → **App registrations** → **New registration**.
2. Fill in:
   - **Name**: anything descriptive (e.g. `group-auth-app`)
   - **Supported account types**: *Accounts in this organizational directory only*
   - **Redirect URI**: choose **Web** and enter `http://localhost:3000/auth/callback`
3. Click **Register**.
4. Copy the **Application (client) ID** → this is your `CLIENT_ID`.
5. Copy the **Directory (tenant) ID** → this is your `TENANT_ID`.

### 2 — Create a client secret

1. In your app registration → **Certificates & secrets** → **New client secret**.
2. Set an expiry (≤ 24 months recommended).
3. Click **Add** and **immediately copy the Value** — Azure will not show it again.
4. This is your `CLIENT_SECRET`.

> **Tip — use a certificate instead of a secret in production.**
> Replace `clientSecret` with `clientCertificate` in `config/msalConfig.js` and store the private key in Azure Key Vault.

### 3 — Add API permissions

1. In your app registration → **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions**.
2. Search for and add:
   - `User.Read` — read the signed-in user's profile
   - `GroupMember.Read.All` — check group membership
3. Click **Grant admin consent for \<your tenant\>** and confirm.

The permissions panel should show a green tick next to both permissions.

### 4 — Get the required group's Object ID

1. In Azure AD → **Groups** → find (or create) the security group that should have access.
2. Open the group → copy its **Object ID**.
3. This is your `REQUIRED_GROUP_ID`.

### 5 — (Optional) Verify the redirect URI for production

When you deploy, add your production callback URL alongside the localhost one:

**Authentication** → **Redirect URIs** → add `https://yourdomain.com/auth/callback`

---

## Local development

### 1 — Clone and install

```bash
git clone <repo-url>
cd aadintnode
npm install
```

### 2 — Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in every value (see [Environment variables reference](#environment-variables-reference)).

Generate a strong session secret:

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

### 3 — Run the development server

```bash
npm run dev        # nodemon — restarts on file changes
# or
npm start          # plain node
```

Open [http://localhost:3000](http://localhost:3000).

---

## Environment variables reference

| Variable | Required | Description |
|----------|----------|-------------|
| `TENANT_ID` | Yes | Azure AD Directory (tenant) ID |
| `CLIENT_ID` | Yes | Azure AD Application (client) ID |
| `CLIENT_SECRET` | Yes | Client secret value from Azure AD |
| `REQUIRED_GROUP_ID` | Yes | Object ID of the AD group that may access this app |
| `REDIRECT_URI` | Yes | Must match what is registered in Azure AD. Default: `http://localhost:3000/auth/callback` |
| `POST_LOGOUT_REDIRECT_URI` | No | Where Azure AD redirects after logout. Default: `http://localhost:3000` |
| `SESSION_SECRET` | Yes | Long random string used to sign session cookies. **Required in production.** |
| `PORT` | No | HTTP port. Default: `3000` |
| `NODE_ENV` | No | `development` or `production`. Controls secure cookies and logging. |

---

## How authentication works

```
1.  GET /auth/login
      └─ Server generates a cryptographically random `state` value
      └─ Stores it in the session (CSRF guard)
      └─ Builds an Azure AD authorization URL and redirects the browser

2.  User authenticates on Microsoft's domain (password, MFA, etc.)

3.  GET /auth/callback?code=…&state=…
      └─ Server validates `state` matches the session value (CSRF check)
      └─ Exchanges the authorization code for an access token (MSAL)
      └─ Calls POST https://graph.microsoft.com/v1.0/me/checkMemberGroups
           with the required group ID
      └─ NOT in group → destroys session → redirects to /auth/denied
      └─ IN group     → fetches user profile from Graph
                      → stores { name, email, username, … } in session
                      → stores access token in session (server-side only)
                      → redirects to /

4.  Browser loads /
      └─ SPA fetches GET /api/session
      └─ Server reads session cookie (HttpOnly — JS cannot access it)
      └─ Returns { authenticated, authorized, user } JSON
      └─ SPA renders the appropriate view (login / denied / home)

5.  GET /auth/logout
      └─ Destroys the server session
      └─ Redirects to Azure AD logout endpoint to clear the SSO cookie
```

---

## API reference

All endpoints that return data use JSON. Errors follow `{ "error": "message" }`.

| Method | Path | Auth required | Description |
|--------|------|--------------|-------------|
| `GET` | `/auth/login` | No | Initiates Azure AD login flow |
| `GET` | `/auth/callback` | No | OAuth2 callback — do not call directly |
| `GET` | `/auth/logout` | No | Clears session and logs out of Azure AD |
| `GET` | `/auth/denied` | No | Shown when the user lacks group membership |
| `GET` | `/api/session` | No | Returns current session state (safe to poll) |
| `GET` | `/api/profile` | Yes + authorized | Returns the full server-side user object |

### `GET /api/session` — example responses

**Not logged in:**
```json
{ "authenticated": false, "authorized": false }
```

**Logged in but not in group:**
```json
{ "authenticated": true, "authorized": false }
```

**Logged in and authorized:**
```json
{
  "authenticated": true,
  "authorized": true,
  "user": {
    "name": "Jane Smith",
    "email": "jane@contoso.com",
    "username": "jane@contoso.com",
    "jobTitle": "Engineer",
    "department": "Engineering"
  }
}
```

---

## Production deployment

### General hardening

Before deploying to any host, make these changes:

1. **Set `NODE_ENV=production`** — enables secure cookies (HTTPS-only) and suppresses MSAL debug logs.
2. **Set a strong `SESSION_SECRET`** — the app throws at startup if this is missing in production.
3. **Use HTTPS** — `secure: true` cookies require TLS. Let your hosting platform or a reverse proxy (nginx, Caddy) terminate TLS.
4. **Replace MemoryStore** with a persistent session store (see [Session store for production](#session-store-for-production)).
5. **Add the production redirect URI** to your Azure AD app registration (`https://yourdomain.com/auth/callback`).
6. **Rotate the client secret** before expiry and update the environment variable without downtime.

---

### Deploy to Azure App Service

Azure App Service is the simplest match for this stack since it integrates natively with Azure AD.

#### Step 1 — Create the App Service

```bash
# Install the Azure CLI if needed: https://docs.microsoft.com/cli/azure/install-azure-cli
az login

# Create a resource group (skip if you have one)
az group create --name rg-groupauth --location eastus

# Create an App Service Plan (free tier for testing)
az appservice plan create \
  --name plan-groupauth \
  --resource-group rg-groupauth \
  --sku B1 \
  --is-linux

# Create the Web App
az webapp create \
  --name <your-app-name> \
  --resource-group rg-groupauth \
  --plan plan-groupauth \
  --runtime "NODE:22-lts"
```

#### Step 2 — Set environment variables

```bash
az webapp config appsettings set \
  --name <your-app-name> \
  --resource-group rg-groupauth \
  --settings \
    TENANT_ID="<tenant-id>" \
    CLIENT_ID="<client-id>" \
    CLIENT_SECRET="<client-secret>" \
    REQUIRED_GROUP_ID="<group-object-id>" \
    REDIRECT_URI="https://<your-app-name>.azurewebsites.net/auth/callback" \
    POST_LOGOUT_REDIRECT_URI="https://<your-app-name>.azurewebsites.net" \
    SESSION_SECRET="<long-random-string>" \
    NODE_ENV="production"
```

> Never commit secrets to `.env` or source control. On Azure, use **App Settings** (above) or reference them from **Azure Key Vault** using Key Vault references.

#### Step 3 — Deploy the code

**Option A — GitHub Actions (recommended):**

1. In the Azure Portal → your Web App → **Deployment Center** → GitHub → authorize and choose your repository.
2. Azure will create a GitHub Actions workflow that builds and deploys on every push to `main`.

**Option B — ZIP deploy via CLI:**

```bash
# From the project root (exclude node_modules — App Service installs them)
zip -r deploy.zip . --exclude "node_modules/*" --exclude ".env" --exclude ".git/*"

az webapp deployment source config-zip \
  --name <your-app-name> \
  --resource-group rg-groupauth \
  --src deploy.zip
```

#### Step 4 — Update the redirect URI in Azure AD

In your App Registration → **Authentication** → add:
```
https://<your-app-name>.azurewebsites.net/auth/callback
```

#### Step 5 — Verify

Visit `https://<your-app-name>.azurewebsites.net` — the sign-in flow should work end-to-end.

---

### Deploy with Docker

#### Dockerfile

Create a `Dockerfile` in the project root:

```dockerfile
FROM node:22-alpine AS base
WORKDIR /app

# Install production dependencies only
COPY package*.json ./
RUN npm ci --omit=dev

# Copy application source
COPY config/      config/
COPY middleware/  middleware/
COPY routes/      routes/
COPY services/    services/
COPY public/      public/
COPY server.js    ./

# Non-root user for security
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser

EXPOSE 3000
ENV NODE_ENV=production

CMD ["node", "server.js"]
```

#### Build and run locally

```bash
docker build -t aad-group-auth .

docker run -p 3000:3000 \
  -e TENANT_ID="<tenant-id>" \
  -e CLIENT_ID="<client-id>" \
  -e CLIENT_SECRET="<client-secret>" \
  -e REQUIRED_GROUP_ID="<group-object-id>" \
  -e REDIRECT_URI="http://localhost:3000/auth/callback" \
  -e POST_LOGOUT_REDIRECT_URI="http://localhost:3000" \
  -e SESSION_SECRET="<long-random-string>" \
  aad-group-auth
```

#### Docker Compose (with Redis session store)

```yaml
# docker-compose.yml
services:
  app:
    build: .
    ports:
      - "3000:3000"
    environment:
      NODE_ENV: production
      SESSION_STORE: redis
      REDIS_URL: redis://redis:6379
      # Load secrets from a .env file that is NOT committed to git
    env_file: .env
    depends_on:
      - redis
    restart: unless-stopped

  redis:
    image: redis:7-alpine
    restart: unless-stopped
    volumes:
      - redis_data:/data

volumes:
  redis_data:
```

#### Push to a container registry and deploy

```bash
# Azure Container Registry example
az acr login --name <registry-name>
docker tag aad-group-auth <registry-name>.azurecr.io/aad-group-auth:latest
docker push <registry-name>.azurecr.io/aad-group-auth:latest

# Then deploy to Azure Container Instances, AKS, or App Service for Containers
```

---

### Session store for production

The default `MemoryStore` is **not suitable for production**: it is not persisted across restarts and grows unbounded under load.

#### Option A — MongoDB (connect-mongo)

```bash
npm install connect-mongo
```

In `server.js`, replace the MemoryStore block:

```js
const MongoStore = require('connect-mongo');

// inside app.use(session({ ... })):
store: MongoStore.create({
  mongoUrl: process.env.MONGODB_URI,   // e.g. mongodb+srv://...
  ttl: 8 * 60 * 60,                    // 8 hours, matches cookie maxAge
  autoRemove: 'native',
}),
```

Add `MONGODB_URI` to your environment variables.

#### Option B — Redis (connect-redis)

```bash
npm install connect-redis redis
```

```js
const { createClient } = require('redis');
const RedisStore = require('connect-redis').default;

const redisClient = createClient({ url: process.env.REDIS_URL });
redisClient.connect().catch(console.error);

// inside app.use(session({ ... })):
store: new RedisStore({ client: redisClient, ttl: 8 * 60 * 60 }),
```

Add `REDIS_URL` to your environment variables.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| `AADSTS50011: The redirect URI does not match` | Redirect URI mismatch | Ensure the URI in `.env` exactly matches the one registered in Azure AD (including trailing slash) |
| `AADSTS65001: The user or administrator has not consented` | Missing admin consent | In Azure AD → API permissions → Grant admin consent |
| `Access denied` even for a group member | Incorrect group Object ID | Double-check the **Object ID** of the group (not the display name or email) |
| `GroupMember.Read.All` permission error | Missing permission or no admin consent | Add `GroupMember.Read.All` delegated permission and grant admin consent |
| Session lost on every restart | Using MemoryStore in production | Switch to MongoDB or Redis session store |
| Cookie not sent (SPA fetch returns 401) | Missing `credentials: 'same-origin'` | The `/api/session` fetch already includes this; check for custom fetch wrappers |
| `SESSION_SECRET must be set` error | Missing env var in production | Set the `SESSION_SECRET` environment variable |

---

## Security notes

- **No secrets in client code** — The browser receives only a signed HttpOnly session cookie. The Azure AD client secret and all tokens are confined to the server process.
- **CSRF protection** — The login flow uses a cryptographically random `state` parameter stored in the session and validated on callback.
- **Secure cookies** — In production (`NODE_ENV=production`) cookies are `Secure` (HTTPS-only), `HttpOnly`, and `SameSite=Lax`.
- **Content Security Policy** — Helmet is configured with a strict CSP that blocks inline scripts and external resource loads.
- **Group check is server-enforced** — Group membership is checked via the Microsoft Graph API on every login. Removing a user from the AD group takes effect on their next login.
- **Client secret rotation** — Secrets expire. Set a calendar reminder to rotate before expiry and update the environment variable (no code change required).
- **Principle of least privilege** — The app requests only `User.Read` and `GroupMember.Read.All`. Do not add broader permissions like `Directory.ReadWrite.All` unless your use case requires them.
