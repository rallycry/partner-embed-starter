export function tunnelProviderKind(origin: string): "trycloudflare" | "ngrok" | null {
  try {
    const url = new URL(origin)
    if (url.protocol !== "https:") return null
    const host = url.hostname.toLowerCase()
    if (host.endsWith(".trycloudflare.com")) return "trycloudflare"
    if (host.endsWith(".ngrok-free.app") || host.endsWith(".ngrok.io")) return "ngrok"
    return null
  } catch {
    return null
  }
}

export function isEphemeralTunnelOrigin(origin: string): boolean {
  return tunnelProviderKind(origin) !== null
}

export function extractTryCloudflareUrl(text: string): string | null {
  const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i)
  return match ? match[0].toLowerCase() : null
}
