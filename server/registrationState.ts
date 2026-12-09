import { createHash } from "node:crypto"
import { readFileSync, writeFileSync, renameSync } from "node:fs"
import type { AppConnectionSsoStatus } from "../src/shared/types"

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")

export function registrationKey(apiBase: string, organizationId: number): string {
  return hash([apiBase.replace(/\/+$/, ""), organizationId])
}

export function registrationFingerprint(provider: { issuerUrl: string; clientId: string; clientSecret: string }, status: AppConnectionSsoStatus): string {
  return hash([status.id, provider.issuerUrl, provider.clientId, provider.clientSecret])
}

export function readRegistrationState(path: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"))
    if (!value || typeof value !== "object" || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter(([, fingerprint]) => typeof fingerprint === "string"))
  } catch {
    return {}
  }
}

export function saveRegistrationState(path: string, key: string, fingerprint: string): void {
  const state = { ...readRegistrationState(path), [key]: fingerprint }
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(state), { mode: 0o600 })
  renameSync(temp, path)
}
