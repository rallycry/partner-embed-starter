export function isLocalConnectionRequest(address: string | undefined, headers: Headers): boolean {
  if (!address || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address)) return false
  const host = headers.get("host")
  if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return false
  for (const name of headers.keys()) {
    if (name === "forwarded" || name.startsWith("x-forwarded-") || name.startsWith("cf-")
      || name.startsWith("ngrok-") || name === "x-real-ip" || name === "true-client-ip") return false
  }
  const origin = headers.get("origin")
  return (!origin || origin === `http://${host}` || origin === `https://${host}`)
    && headers.get("sec-fetch-site") !== "cross-site"
}
