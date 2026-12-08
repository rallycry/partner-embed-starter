import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { type ChildProcess, spawn } from "node:child_process"
import { resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import {
  decodeConnectionCode,
  type DecodedConnectionConfig,
  RallyCryPartnerClient,
} from "../server/rallycryClient"

const ENV_FILE_PATH = resolve(process.cwd(), ".env.local")

export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const eqIndex = line.indexOf("=")
    if (eqIndex <= 0) continue
    const key = line.slice(0, eqIndex).trim()
    let value = line.slice(eqIndex + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (key) result[key] = value
  }
  return result
}

export function formatEnvFile(values: Record<string, string | undefined>): string {
  const lines: string[] = []
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string" || value.length === 0) continue
    const clean = value.replace(/[\r\n]/g, "")
    lines.push(`${key}=${clean}`)
  }
  return lines.length > 0 ? `${lines.join("\n")}\n` : ""
}

export function encodeConnectionCode(config: DecodedConnectionConfig): string {
  const payload = {
    v: 1,
    apiBase: config.apiBase.replace(/\/+$/, ""),
    webBase: config.webBase.replace(/\/+$/, ""),
    apiKey: config.apiKey,
    ...(config.orgKey ? { orgKey: config.orgKey } : {}),
    ...(config.inviteUrl ? { inviteUrl: config.inviteUrl } : {}),
  }
  return `rc_connect_${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`
}

export function isLocalUrl(rawUrl: string): boolean {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase()
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname.endsWith(".localhost")
  } catch {
    return false
  }
}

export function isEphemeralTunnelOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname.toLowerCase()
    return (
      hostname.endsWith(".trycloudflare.com") ||
      hostname.endsWith(".ngrok-free.app") ||
      hostname.endsWith(".ngrok.io")
    )
  } catch {
    return false
  }
}

export function extractTryCloudflareUrl(text: string): string | null {
  const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)
  return match ? match[0].toLowerCase() : null
}

export function resolveBrowserOpenCommand(url: string, platform: NodeJS.Platform = process.platform): string[] | null {
  if (platform === "darwin") return ["open", url]
  if (platform === "linux") return ["xdg-open", url]
  if (platform === "win32") return ["cmd", "/c", "start", "", url]
  return null
}

export function buildAdminApiKeysUrl(webBase: string, orgKey?: string): string {
  const base = webBase.replace(/\/+$/, "")
  const cleanOrg = orgKey?.trim()
  return cleanOrg ? `${base}/${encodeURIComponent(cleanOrg)}/administration` : base
}

function openUrlInBrowser(url: string): void {
  const cmd = resolveBrowserOpenCommand(url)
  if (!cmd || cmd.length === 0) {
    process.stdout.write(`Open in your browser: ${url}\n`)
    return
  }
  const executable = cmd[0]
  if (!executable) return
  try {
    const child = spawn(executable, cmd.slice(1), { detached: true, stdio: "ignore" })
    child.unref()
  } catch {
    process.stdout.write(`Open in your browser: ${url}\n`)
  }
}

async function waitForUrlReady(url: string, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      void 0
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

async function askYesNo(
  rl: ReturnType<typeof createInterface>,
  prompt: string,
  defaultYes: boolean,
): Promise<boolean> {
  const answer = (await rl.question(prompt)).trim().toLowerCase()
  if (!answer) return defaultYes
  return answer === "y" || answer === "yes"
}

interface QuickstartConfig {
  connectCode?: string
  publicOrigin?: string
  apiBase?: string
  webBase?: string
  orgKey?: string
  inviteUrl?: string
}

function configFromEnvMap(envMap: Record<string, string>): QuickstartConfig | null {
  const code = envMap.RC_CONNECT_CODE?.trim()
  const rawPublicOrigin = envMap.PUBLIC_ORIGIN?.trim() || undefined
  const publicOrigin = rawPublicOrigin && !isEphemeralTunnelOrigin(rawPublicOrigin) ? rawPublicOrigin : undefined
  if (code) {
    try {
      const decoded = decodeConnectionCode(code)
      return {
        connectCode: code,
        publicOrigin,
        apiBase: decoded.apiBase,
        webBase: decoded.webBase,
        orgKey: decoded.orgKey,
        inviteUrl: decoded.inviteUrl,
      }
    } catch {
      return null
    }
  }
  const apiBase = envMap.RC_API_BASE?.trim()
  const webBase = envMap.RC_WEB_BASE?.trim()
  const apiKey = envMap.RC_API_KEY?.trim()
  if (apiBase && webBase && apiKey) {
    const decoded: DecodedConnectionConfig = {
      apiBase,
      webBase,
      apiKey,
      orgKey: envMap.RC_ORG_KEY?.trim() || undefined,
      inviteUrl: envMap.RC_INVITE_URL?.trim() || undefined,
    }
    return {
      connectCode: encodeConnectionCode(decoded),
      publicOrigin,
      apiBase: decoded.apiBase,
      webBase: decoded.webBase,
      orgKey: decoded.orgKey,
      inviteUrl: decoded.inviteUrl,
    }
  }
  return null
}

async function promptFreshConfig(
  rl: ReturnType<typeof createInterface>,
  noOpen: boolean,
): Promise<QuickstartConfig> {
  while (true) {
    const rawCode = (
      await rl.question(
        "\n1) Paste your rc_connect_... setup code (or press Enter for manual Dev/Local setup): ",
      )
    ).trim()

    let candidate: DecodedConnectionConfig | null = null
    if (rawCode) {
      try {
        candidate = decodeConnectionCode(rawCode)
      } catch (err) {
        process.stdout.write(
          `Invalid setup code (${err instanceof Error ? err.message : String(err)}). Try again.\n`,
        )
        continue
      }
    } else {
      process.stdout.write(
        "\nSelect Rally Cry target environment:\n" +
          "  [1] Rally Cry Dev (https://dev.rallycry.gg)\n" +
          "  [2] Local Rally Cry (http://localhost:4000)\n" +
          "  [3] Custom URLs\n",
      )
      const choice = ((await rl.question("Choice [1]: ")).trim() || "1").toLowerCase()
      let apiBase = "https://api.dev.rallycry.gg"
      let webBase = "https://dev.rallycry.gg"
      if (choice === "2" || choice === "local") {
        apiBase = "http://localhost:9080"
        webBase = "http://localhost:4000"
      } else if (choice === "3" || choice === "custom") {
        apiBase = (await rl.question("Rally Cry API base URL: ")).trim().replace(/\/+$/, "")
        webBase = (await rl.question("Rally Cry Web base URL: ")).trim().replace(/\/+$/, "")
        if (!apiBase || !webBase) {
          process.stdout.write("Both API and Web URLs are required for custom mode.\n")
          continue
        }
      }

      const orgKey =
        (await rl.question("Organization key (optional, e.g. partner-sandbox): ")).trim() || undefined
      const adminUrl = buildAdminApiKeysUrl(webBase, orgKey)
      process.stdout.write(
        `\nRequired Developer API key scopes: competitions:read, entries:read, matches:read, and staff-granted app_connection:write\n`,
      )
      if (!noOpen) {
        const shouldOpen = await askYesNo(
          rl,
          `Open ${adminUrl} in your browser to create or copy an API key? [y/N]: `,
          false,
        )
        if (shouldOpen) openUrlInBrowser(adminUrl)
      } else {
        process.stdout.write(`Admin URL: ${adminUrl}\n`)
      }

      const apiKey = (
        await rl.question("2) Paste Developer API key (rck_..., or Enter to paste later in UI): ")
      ).trim()
      if (!apiKey) {
        process.stdout.write("Launching starter without pre-saved credentials.\n")
        return { webBase, orgKey }
      }
      candidate = { apiBase, webBase, apiKey, orgKey }
    }

    try {
      const client = new RallyCryPartnerClient(candidate.apiBase, candidate.apiKey)
      const me = await client.getMe()
      const linkedNames = me.linkedOrganizations.map((org) => org.name ?? org.key ?? `#${String(org.id)}`)
      process.stdout.write(
        `Verified API key for ${me.organizationName ?? me.organizationKey ?? `org #${String(me.organizationId)}`}` +
          (linkedNames.length > 0 ? ` (linked: ${linkedNames.join(", ")})` : "") +
          "\n",
      )
      if (!me.scopes.includes("app_connection:write")) {
        process.stdout.write(
          "Warning: API key lacks app_connection:write; embed origins and OIDC must be set in Rally Cry org settings.\n",
        )
      }

      const finalConfig: DecodedConnectionConfig = {
        ...candidate,
        orgKey: me.organizationKey ?? candidate.orgKey,
      }
      const connectCode = encodeConnectionCode(finalConfig)
      writeFileSync(
        ENV_FILE_PATH,
        formatEnvFile({
          RC_CONNECT_CODE: connectCode,
        }),
        { mode: 0o600 },
      )
      process.stdout.write("Saved connection settings to .env.local\n")
      return {
        connectCode,
        apiBase: finalConfig.apiBase,
        webBase: finalConfig.webBase,
        orgKey: finalConfig.orgKey,
        inviteUrl: finalConfig.inviteUrl,
      }
    } catch (err) {
      process.stdout.write(
        `Credential check failed: ${err instanceof Error ? err.message : String(err)}\n`,
      )
      const retry = await askYesNo(rl, "Retry setup? (No launches starter disconnected) [Y/n]: ", true)
      if (!retry) return { apiBase: candidate.apiBase, webBase: candidate.webBase, orgKey: candidate.orgKey }
    }
  }
}

async function startCloudflaredTunnel(localUrl: string): Promise<{ process: ChildProcess; publicOrigin: string }> {
  return new Promise((resolveTunnel, rejectTunnel) => {
    const child = spawn("cloudflared", ["tunnel", "--url", localUrl], {
      stdio: ["ignore", "pipe", "pipe"],
    })
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill("SIGTERM")
      rejectTunnel(new Error("Timed out waiting for cloudflared tunnel URL after 20s."))
    }, 20_000)

    const onChunk = (chunk: Buffer) => {
      if (settled) return
      const found = extractTryCloudflareUrl(chunk.toString("utf8"))
      if (!found) return
      settled = true
      clearTimeout(timer)
      resolveTunnel({ process: child, publicOrigin: found })
    }

    child.stdout.on("data", onChunk)
    child.stderr.on("data", onChunk)
    child.on("error", (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectTunnel(err)
    })
    child.on("exit", (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectTunnel(new Error(`cloudflared exited with code ${String(code ?? "unknown")} before publishing a URL.`))
    })
  })
}

async function resolveRemotePublicOrigin(
  rl: ReturnType<typeof createInterface>,
  resolved: QuickstartConfig,
): Promise<{ publicOrigin?: string; tunnelProcess?: ChildProcess }> {
  if (resolved.publicOrigin) {
    return { publicOrigin: resolved.publicOrigin }
  }
  if (!resolved.apiBase || isLocalUrl(resolved.apiBase)) {
    return {}
  }

  process.stdout.write(
    "\nHosted Rally Cry servers require a public HTTPS host origin for both iframe frame-ancestors and /partner-oauth OIDC.\n",
  )

  const cloudflaredPath = Bun.which("cloudflared")
  if (cloudflaredPath) {
    const startAuto = await askYesNo(
      rl,
      "Start automatic HTTPS tunnel via cloudflared so hosted Rally Cry can embed and run OIDC? [Y/n]: ",
      true,
    )
    if (startAuto) {
      try {
        process.stdout.write("Launching cloudflared quick tunnel for http://localhost:4300...\n")
        const started = await startCloudflaredTunnel("http://localhost:4300")
        process.stdout.write(`Tunnel ready at ${started.publicOrigin}\n`)
        return { publicOrigin: started.publicOrigin, tunnelProcess: started.process }
      } catch (err) {
        process.stdout.write(
          `Automatic cloudflared tunnel failed (${err instanceof Error ? err.message : String(err)}).\n`,
        )
      }
    }
  } else {
    process.stdout.write(
      "cloudflared is not installed. Install with `brew install cloudflared` and expose localhost via:\n" +
        "  cloudflared tunnel --url http://localhost:4300\n",
    )
  }

  const originAnswer = (
    await rl.question("Optional PUBLIC_ORIGIN (https://..., or press Enter for discovery-only on localhost): ")
  ).trim()
  if (!originAnswer) {
    process.stdout.write(
      "Tip: Expose localhost for embeds & OIDC anytime with: cloudflared tunnel --url http://localhost:4300\n",
    )
    return {}
  }
  const cleanOrigin = originAnswer.replace(/\/+$/, "")
  if (resolved.connectCode && !isEphemeralTunnelOrigin(cleanOrigin)) {
    writeFileSync(
      ENV_FILE_PATH,
      formatEnvFile({
        RC_CONNECT_CODE: resolved.connectCode,
        PUBLIC_ORIGIN: cleanOrigin,
      }),
      { mode: 0o600 },
    )
  }
  return { publicOrigin: cleanOrigin }
}

async function runQuickstart(): Promise<void> {
  const args = new Set(process.argv.slice(2))
  const noOpen = args.has("--no-open")
  const reconfigure = args.has("--reconfigure")

  process.stdout.write("Rally Cry Partner Embed Starter - Quickstart\n")
  const rl = createInterface({ input: process.stdin, output: process.stdout })

  let resolved: QuickstartConfig | null = null
  let tunnelProcess: ChildProcess | undefined
  try {
    if (!reconfigure && existsSync(ENV_FILE_PATH)) {
      const saved = configFromEnvMap(parseEnvFile(readFileSync(ENV_FILE_PATH, "utf8")))
      if (saved) {
        process.stdout.write(
          `Found saved setup in .env.local (${saved.webBase ?? "custom"}` +
            (saved.orgKey ? ` / org: ${saved.orgKey}` : "") +
            ").\n",
        )
        const reuse = await askYesNo(rl, "Reuse saved setup in .env.local? [Y/n]: ", true)
        if (reuse) resolved = saved
      }
    }

    if (!resolved) {
      resolved = await promptFreshConfig(rl, noOpen)
    }

    const remoteOrigin = await resolveRemotePublicOrigin(rl, resolved)
    tunnelProcess = remoteOrigin.tunnelProcess
    const publicOrigin = remoteOrigin.publicOrigin

    const childEnv: Record<string, string | undefined> = {
      ...process.env,
      ...(resolved.connectCode ? { RC_CONNECT_CODE: resolved.connectCode } : {}),
      ...(publicOrigin ? { PUBLIC_ORIGIN: publicOrigin } : {}),
    }

    process.stdout.write("\nStarting partner backend (:4301) and Vite frontend (:4300)...\n")
    const backend = spawn("bun", ["--hot", "server/index.ts"], {
      stdio: "inherit",
      env: childEnv,
    })
    const frontend = spawn("bunx", ["vite", "--host", "0.0.0.0", "--port", "4300"], {
      stdio: "inherit",
      env: childEnv,
    })

    const shutdown = () => {
      backend.kill("SIGTERM")
      frontend.kill("SIGTERM")
      tunnelProcess?.kill("SIGTERM")
    }
    process.on("SIGINT", () => {
      shutdown()
      process.exit(0)
    })
    process.on("SIGTERM", () => {
      shutdown()
      process.exit(0)
    })

    const [apiUp, uiUp] = await Promise.all([
      waitForUrlReady("http://127.0.0.1:4301/api/connection"),
      waitForUrlReady("http://127.0.0.1:4300"),
    ])

    const starterUrl = publicOrigin ?? "http://localhost:4300"
    if (publicOrigin && apiUp && uiUp) {
      await waitForUrlReady(`${publicOrigin}/api/connection`, 30_000)
    }
    if (apiUp && uiUp) {
      process.stdout.write(`\nStarter ready at ${starterUrl}\n`)
      if (!noOpen) {
        openUrlInBrowser(starterUrl)
        if (resolved.inviteUrl) {
          const openInvite = await askYesNo(
            rl,
            `Open sandbox org invite page (${resolved.inviteUrl}) too? [Y/n]: `,
            true,
          )
          if (openInvite) openUrlInBrowser(resolved.inviteUrl)
        }
      }
    } else {
      process.stdout.write(`Servers starting; open ${starterUrl} once ready.\n`)
    }

    rl.close()

    process.stdout.write(
      "\nNext steps in the UI:\n" +
        "  1. Click any linked competition to load the chromeless ?noLayout=1&embed=1 embed.\n" +
        "  2. Open Inspector to switch theme presets and watch live rc:embed:theme messages.\n" +
        "  3. Click Sign in with Partner SSO to test Tier-1 zero-PII linking and inspect the JWT.\n" +
        "Press Ctrl+C to stop.\n",
    )

    await new Promise<void>((resolveExit) => {
      let exited = false
      const onExit = () => {
        if (exited) return
        exited = true
        shutdown()
        resolveExit()
      }
      backend.on("exit", onExit)
      frontend.on("exit", onExit)
    })
  } finally {
    tunnelProcess?.kill("SIGTERM")
    rl.close()
  }
}

if (import.meta.main) {
  runQuickstart().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(1)
  })
}
