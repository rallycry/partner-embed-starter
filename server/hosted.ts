import { DurableObject } from "cloudflare:workers"
import { Hono } from "hono"
import type { JWK } from "jose"
import type { ConnectionStatus } from "../src/shared/types"
import { createOidcRouter, type OidcRecordStore } from "./oidc"
import { RallyCryPartnerClient } from "./rallycryClient"

interface Env {
  ASSETS: Fetcher
  DEMO: DurableObjectNamespace<HostedDemo>
  PUBLIC_ORIGIN: string
  RC_API_BASE: string
  RC_WEB_BASE: string
  RC_ORG_KEY: string
  RC_API_KEY: string
  PARTNER_OIDC_CLIENT_SECRET: string
  PARTNER_OIDC_SIGNING_KEY: string
}

const RENEWAL_MS = 5 * 60 * 1000
const CLIENT_ID = "ggcircuit-hosted-demo"
const LABEL = "ggCircuit"

export class HostedDemo extends DurableObject<Env> {
  private readonly app = new Hono()
  private readonly client: RallyCryPartnerClient
  private redirectUri: string | null = null
  private connection?: Promise<ConnectionStatus>
  private registeredAt = 0

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.client = new RallyCryPartnerClient(env.RC_API_BASE, env.RC_API_KEY, (input, init) => fetch(input, init))
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS oidc_records (
        key TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS oidc_expiry ON oidc_records (expires_at);
    `)

    this.app.use("*", async (c, next) => {
      await next()
      c.header("Cache-Control", "no-store")
    })

    this.app.get("/api/connection", async (c) => {
      try {
        return c.json(await this.ensureConnection())
      } catch {
        return c.json({
          hosted: true,
          connected: false,
          registrationError: "The ggCircuit demo is temporarily unavailable. Reload to try again.",
        })
      }
    })
    this.app.all("/api/connection", (c) => c.body(null, 405, { Allow: "GET" }))

    this.app.get("/api/competitions", async (c) => {
      try {
        const result = await this.client.listCompetitions({
          organizationKey: env.RC_ORG_KEY,
          includeLinked: false,
          q: c.req.query("q") || undefined,
        })
        return c.json(result)
      } catch {
        return c.json({ error: "Could not load ggCircuit competitions." }, 502)
      }
    })

    this.app.use("/partner-oauth/authorize", async (c, next) => {
      try {
        await this.ensureConnection()
      } catch {
        return c.json({ error: "temporarily_unavailable" }, 503)
      }
      await next()
    })
    this.app.route("/partner-oauth", createOidcRouter(env.PUBLIC_ORIGIN, () => this.redirectUri, {
      runtime: { clientId: CLIENT_ID, clientSecret: env.PARTNER_OIDC_CLIENT_SECRET, ssoLabel: LABEL },
      signingKey: JSON.parse(env.PARTNER_OIDC_SIGNING_KEY) as JWK,
      createStore: (namespace) => this.createStore(namespace),
    }))
  }

  fetch(request: Request) {
    return this.app.fetch(request)
  }

  async renew() {
    await this.ensureConnection()
  }

  async alarm() {
    const { storage } = this.ctx
    storage.sql.exec("DELETE FROM oidc_records WHERE expires_at <= ?", Date.now())
    const next = storage.sql.exec<{ expiry: number | null }>(
      "SELECT MIN(expires_at) AS expiry FROM oidc_records",
    ).one().expiry
    if (next !== null) await storage.setAlarm(next)
  }

  private createStore<T extends { expiresAt: number }>(namespace: string): OidcRecordStore<T> {
    const { storage } = this.ctx
    const decode = (rows: { payload: string }[]) =>
      rows[0] ? JSON.parse(rows[0].payload) as T : undefined
    return {
      async put(key, record) {
        storage.sql.exec(
          "INSERT INTO oidc_records (key, expires_at, payload) VALUES (?, ?, ?)",
          `${namespace}:${key}`, record.expiresAt, JSON.stringify(record),
        )
        const alarm = await storage.getAlarm()
        if (alarm === null || alarm > record.expiresAt) await storage.setAlarm(record.expiresAt)
      },
      async read(key) {
        return decode(storage.sql.exec<{ payload: string }>(
          "SELECT payload FROM oidc_records WHERE key = ? AND expires_at > ?",
          `${namespace}:${key}`, Date.now(),
        ).toArray())
      },
      async take(key) {
        return decode(storage.sql.exec<{ payload: string }>(
          "DELETE FROM oidc_records WHERE key = ? AND expires_at > ? RETURNING payload",
          `${namespace}:${key}`, Date.now(),
        ).toArray())
      },
    }
  }

  private ensureConnection() {
    if (Date.now() - this.registeredAt >= RENEWAL_MS) {
      this.registeredAt = Date.now()
      this.connection = this.register().catch((error: unknown) => {
        this.registeredAt = 0
        throw error
      })
    }
    return this.connection!
  }

  private async register(): Promise<ConnectionStatus> {
    const env = this.env
    const me = await this.client.getMe()
    if (me.organizationKey !== env.RC_ORG_KEY) throw new Error("Unexpected demo organization")
    const { origin, ssoProvider } = await this.client.registerLauncher({
      origin: env.PUBLIC_ORIGIN,
      label: LABEL,
      clientId: CLIENT_ID,
      clientSecret: env.PARTNER_OIDC_CLIENT_SECRET,
    })
    this.redirectUri = ssoProvider.redirectUri
    return {
      hosted: true,
      connected: true,
      apiBase: env.RC_API_BASE,
      webBase: env.RC_WEB_BASE,
      orgKey: me.organizationKey,
      orgName: me.organizationName,
      inviteUrl: null,
      scopes: me.scopes,
      embedOrigins: [origin],
      linkedOrganizations: [],
      ssoProvider,
      registrationError: null,
      ssoLabel: LABEL,
    }
  }
}

export default {
  fetch(request, env) {
    const url = new URL(request.url)
    if (url.origin !== env.PUBLIC_ORIGIN) return new Response(null, { status: 404 })
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/partner-oauth/")) {
      return env.DEMO.getByName(env.RC_ORG_KEY).fetch(request)
    }
    return env.ASSETS.fetch(request)
  },
  async scheduled(_controller, env) {
    await env.DEMO.getByName(env.RC_ORG_KEY).renew()
  },
} satisfies ExportedHandler<Env>
