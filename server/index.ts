import { Hono } from "hono"
import { serveStatic } from "hono/bun"
import { isLocalConnectionRequest } from "./localConnection"
import { z } from "zod"
import type { AppConnectionSsoStatus, ConnectionStatus, LinkedOrganization } from "../src/shared/types"
import {
  createOidcRouter,
  getOidcRuntimeState,
} from "./oidc"
import { decodeConnectionCode, RallyCryApiError, RallyCryPartnerClient, type FetchLike } from "./rallycryClient"

const PORT = Number(process.env.PORT ?? (process.env.NODE_ENV === "production" ? "4300" : "4301"))
const LAUNCHER_RENEWAL_MS = 5 * 60 * 1000

interface StoredConnection {
  apiBase: string
  webBase: string
  apiKey: string
  orgKey: string | null
  orgName: string | null
  inviteUrl: string | null
  scopes: string[]
  embedOrigins: string[]
  linkedOrganizations: LinkedOrganization[]
  ssoProvider: AppConnectionSsoStatus | null
  registrationError: string | null
}

const ConnectInputSchema = z.union([
  z.object({
    connectionCode: z.string().min(1),
    publicOrigin: z.string().url().optional(),
  }),
  z.object({
    apiBase: z.string().url(),
    webBase: z.string().url(),
    apiKey: z.string().min(1),
    orgKey: z.string().min(1).optional(),
    inviteUrl: z.string().url().optional(),
    publicOrigin: z.string().url().optional(),
  }),
])

function requestPublicOrigin(reqUrl: string, override?: string): string {
  const envOrigin = process.env.PUBLIC_ORIGIN
  if (envOrigin) return envOrigin.replace(/\/+$/, "")
  if (override) return override.replace(/\/+$/, "")
  return new URL(reqUrl).origin
}

function buildStatus(connection: StoredConnection | null): ConnectionStatus {
  const oidc = getOidcRuntimeState()
  const provider = connection?.ssoProvider
  return {
    connected: connection !== null,
    apiBase: connection?.apiBase ?? "",
    webBase: connection?.webBase ?? "",
    orgKey: connection?.orgKey ?? null,
    orgName: connection?.orgName ?? null,
    inviteUrl: connection?.inviteUrl ?? null,
    scopes: connection?.scopes ?? [],
    embedOrigins: connection?.embedOrigins ?? [],
    linkedOrganizations: connection?.linkedOrganizations ?? [],
    ssoProvider: provider ? {
      id: provider.id,
      label: provider.label,
      issuerUrl: provider.issuerUrl,
      clientId: provider.clientId,
      enabled: provider.enabled,
      allowOpaqueSubject: provider.allowOpaqueSubject,
      tokenAuthMethod: provider.tokenAuthMethod,
      hasClientSecret: provider.hasClientSecret,
      redirectUri: provider.redirectUri,
    } : null,
    registrationError: connection?.registrationError ?? null,
    ssoLabel: provider?.label ?? oidc.ssoLabel,
  }
}

export function createStarterServer(options?: {
  issuerOrigin?: string
  fetchImpl?: FetchLike
  launcherRenewalMs?: number
}) {
  const app = new Hono<{ Bindings: Bun.Server<unknown> }>()
  let activeConnection: StoredConnection | null = null
  let activePublicOrigin: string | null = null
  let startupConnectPromise: Promise<unknown> | null = null
  let renewalTimer: ReturnType<typeof setInterval> | null = null
  let pendingRenewal: Promise<void> | null = null
  let connectionChange: Promise<unknown> = Promise.resolve()

  function queueConnectionChange<T>(change: () => Promise<T>): Promise<T> {
    const next = connectionChange.then(change)
    connectionChange = next.catch(() => undefined)
    return next
  }

  async function stopRenewingLauncher() {
    if (renewalTimer !== null) clearInterval(renewalTimer)
    renewalTimer = null
    await pendingRenewal
  }

  async function applyConnection(params: {
    apiBase: string
    webBase: string
    apiKey: string
    orgKey?: string
    inviteUrl?: string
    publicOrigin: string
  }): Promise<StoredConnection> {
    const client = new RallyCryPartnerClient(params.apiBase, params.apiKey, options?.fetchImpl)
    const me = await client.getMe()
    const oidc = getOidcRuntimeState()
    const publicOrigin = params.publicOrigin.replace(/\/+$/, "")
    const connection: StoredConnection = {
      apiBase: params.apiBase.replace(/\/+$/, ""),
      webBase: params.webBase.replace(/\/+$/, ""),
      apiKey: params.apiKey,
      orgKey: me.organizationKey ?? params.orgKey ?? null,
      orgName: me.organizationName ?? null,
      inviteUrl: params.inviteUrl ?? null,
      scopes: me.scopes,
      embedOrigins: me.embedOrigins,
      linkedOrganizations: me.linkedOrganizations,
      ssoProvider: null,
      registrationError: null,
    }
    const launcher = { origin: publicOrigin, label: oidc.ssoLabel, clientId: oidc.clientId, clientSecret: oidc.clientSecret }
    const register = async () => {
      try {
        const registration = await client.registerLauncher(launcher)
        connection.embedOrigins = [registration.origin]
        connection.ssoProvider = registration.ssoProvider
        connection.registrationError = null
      } catch (err) {
        const message = err instanceof RallyCryApiError
          ? `${err.code}: ${err.message}`
          : err instanceof Error ? err.message : "Failed to register app connection."
        connection.registrationError = message.replaceAll(params.apiKey, "[redacted]").replaceAll(launcher.clientSecret, "[redacted]")
      }
    }
    await stopRenewingLauncher()
    if (me.scopes.includes("app_connection:write")) {
      await register()
      renewalTimer = setInterval(() => {
        pendingRenewal ??= register().finally(() => { pendingRenewal = null })
      }, options?.launcherRenewalMs ?? LAUNCHER_RENEWAL_MS).unref()
    } else {
      connection.registrationError = "API key lacks app_connection:write; register embed origins and SSO manually."
    }
    activePublicOrigin = publicOrigin
    activeConnection = connection
    return connection
  }

  if (!options?.fetchImpl) {
    const envConnectCode = process.env.RC_CONNECT_CODE?.trim()
    const envApiBase = process.env.RC_API_BASE?.trim()
    const envWebBase = process.env.RC_WEB_BASE?.trim()
    const envApiKey = process.env.RC_API_KEY?.trim()
    const envOrgKey = process.env.RC_ORG_KEY?.trim() || undefined
    const envInviteUrl = process.env.RC_INVITE_URL?.trim() || undefined
    const defaultOrigin =
      options?.issuerOrigin ?? (process.env.NODE_ENV === "production" ? `http://localhost:${String(PORT)}` : "http://localhost:4300")
    const publicOrigin = requestPublicOrigin(defaultOrigin)

    try {
      const initialConfig = envConnectCode
        ? decodeConnectionCode(envConnectCode)
        : envApiBase && envWebBase && envApiKey
          ? {
              apiBase: envApiBase.replace(/\/+$/, ""),
              webBase: envWebBase.replace(/\/+$/, ""),
              apiKey: envApiKey,
              orgKey: envOrgKey,
              inviteUrl: envInviteUrl,
            }
          : null
      if (initialConfig) {
      startupConnectPromise = queueConnectionChange(() => applyConnection({ ...initialConfig, publicOrigin }))
          .catch(() => undefined)
          .finally(() => {
            startupConnectPromise = null
          })
      }
    } catch {
      void 0
    }
  }

  app.use("/api/connection", async (c, next) => {
    if (c.req.method === "POST" || c.req.method === "DELETE") {
      const address = c.env?.requestIP(c.req.raw)?.address
      if (!isLocalConnectionRequest(address, c.req.raw.headers)) {
        return c.json({ error: "Change the connection from the local starter only." }, 403)
      }
    }
    await next()
  })

  app.get("/health", (c) => c.json({ ok: true }))
  app.route("/partner-oauth", createOidcRouter(
  () => options?.issuerOrigin ?? activePublicOrigin ?? undefined,
  () => activeConnection?.ssoProvider?.redirectUri ?? process.env.PARTNER_OIDC_REDIRECT_URI,
))

  app.get("/api/connection", async (c) => {
    if (startupConnectPromise) await startupConnectPromise
    return c.json(buildStatus(activeConnection))
  })

  app.post("/api/connection", async (c) => {
    const raw = await c.req.json().catch(() => null)
    const parsed = ConnectInputSchema.safeParse(raw)
    if (!parsed.success) {
      return c.json({ error: "Provide either connectionCode or { apiBase, webBase, apiKey }." }, 400)
    }
    try {
      const publicOrigin = requestPublicOrigin(c.req.url, parsed.data.publicOrigin)
      const decoded =
        "connectionCode" in parsed.data
          ? decodeConnectionCode(parsed.data.connectionCode)
          : parsed.data
      const conn = await queueConnectionChange(() => applyConnection({ ...decoded, publicOrigin }))
      return c.json(buildStatus(conn))
    } catch (err) {
      if (err instanceof RallyCryApiError) {
        return c.json({ error: err.message, code: err.code }, err.status === 401 ? 401 : 400)
      }
      return c.json({ error: err instanceof Error ? err.message : "Failed to connect." }, 400)
    }
  })

  app.delete("/api/connection", (c) => queueConnectionChange(async () => {
    await stopRenewingLauncher()
    activeConnection = null
    return c.json(buildStatus(null))
  }))

  app.get("/api/competitions", async (c) => {
    if (startupConnectPromise) await startupConnectPromise
    if (!activeConnection) {
      return c.json({ error: "Not connected. Paste an rc_connect_ code first." }, 409)
    }
    try {
      const client = new RallyCryPartnerClient(activeConnection.apiBase, activeConnection.apiKey, options?.fetchImpl)
      const organizationKey = c.req.query("organizationKey") || undefined
      const q = c.req.query("q") || undefined
      const result = await client.listCompetitions({
        includeLinked: true,
        organizationKey,
        q,
        limit: 50,
      })
      return c.json(result)
    } catch (err) {
      if (err instanceof RallyCryApiError) {
        return c.json({ error: err.message, code: err.code }, err.status >= 400 ? (err.status as 400) : 502)
      }
      return c.json({ error: err instanceof Error ? err.message : "Failed to fetch competitions." }, 502)
    }
  })

  if (process.env.NODE_ENV === "production") {
    app.use("/*", serveStatic({ root: "./dist" }))
    app.get("*", serveStatic({ path: "./dist/index.html" }))
  }

  return app
}

if (import.meta.main) {
  const app = createStarterServer()
  Bun.serve({
    port: PORT,
    hostname: "0.0.0.0",
    fetch: app.fetch,
  })
}
