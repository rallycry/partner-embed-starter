import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs"
import { resolve } from "node:path"

export const ENV_FILE_PATH = resolve(process.cwd(), ".env.local")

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

export function readLocalEnv(path = ENV_FILE_PATH): Record<string, string> {
  return existsSync(path) ? parseEnvFile(readFileSync(path, "utf8")) : {}
}

export function writeLocalEnv(values: Record<string, string | undefined>, path = ENV_FILE_PATH): void {
  writeFileSync(path, formatEnvFile(values), { mode: 0o600 })
  chmodSync(path, 0o600)
}

export function ensureOidcClientSecret(path = ENV_FILE_PATH, configured = process.env.PARTNER_OIDC_CLIENT_SECRET): string {
  const saved = readLocalEnv(path)
  const secret = configured || saved.PARTNER_OIDC_CLIENT_SECRET || randomBytes(24).toString("base64url")
  if (saved.PARTNER_OIDC_CLIENT_SECRET !== secret) {
    writeLocalEnv({ ...saved, PARTNER_OIDC_CLIENT_SECRET: secret }, path)
  }
  return secret
}
