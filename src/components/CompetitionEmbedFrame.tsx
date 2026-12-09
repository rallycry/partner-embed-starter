import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, ExternalLink, KeyRound, LogOut } from "lucide-react"
import type { EmbedTheme, PartnerCompetitionSummary, PostMessageLogEntry } from "../shared/types"

export function isAllowedEmbedOrigin(origin: string, webBase: string): boolean {
  try {
    const candidate = new URL(origin)
    const base = new URL(webBase)
    if (candidate.origin === base.origin) return true
    if (candidate.protocol !== base.protocol || candidate.port !== base.port) return false
    const baseHost = base.hostname.toLowerCase()
    const candHost = candidate.hostname.toLowerCase()
    if (baseHost === "localhost" || /^[0-9.]+$/.test(baseHost) || baseHost.includes(":")) return false
    return candHost.endsWith(`.${baseHost}`)
  } catch {
    return false
  }
}

interface CompetitionEmbedFrameProps {
  competition: PartnerCompetitionSummary
  webBase: string
  sandboxOrgKey: string | null
  ssoLabel: string
  theme: EmbedTheme
  onBack: () => void
  onIframeMessage: (direction: PostMessageLogEntry["direction"], type: string, payload: unknown) => void
  onEmbedSrcChange: (url: string) => void
  onReadyStateChange: (state: { authenticated: boolean; subject: string | null }) => void
}

export function CompetitionEmbedFrame({
  competition,
  webBase,
  sandboxOrgKey,
  ssoLabel,
  theme,
  onBack,
  onIframeMessage,
  onEmbedSrcChange,
  onReadyStateChange,
}: CompetitionEmbedFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [iframeHeight, setIframeHeight] = useState(720)
  const [ready, setReady] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [subject, setSubject] = useState<string | null>(null)
  const [authError, setAuthError] = useState<string | null>(null)

  const targetOrgKey = competition.organizationKey ?? sandboxOrgKey ?? ""
  const targetOrigin = useMemo(() => {
    try {
      return new URL(webBase).origin
    } catch {
      return "*"
    }
  }, [webBase])
  const activeFrameOriginRef = useRef<string>(targetOrigin)

  const initialEmbedSrc = useMemo(() => {
    const cleanWebBase = webBase.replace(/\/+$/, "")
    const path = targetOrgKey
      ? `/${encodeURIComponent(targetOrgKey)}/competition/${String(competition.id)}`
      : `/competition/${String(competition.id)}`
    const url = new URL(`${cleanWebBase}${path}`)
    url.searchParams.set("noLayout", "1")
    url.searchParams.set("embed", "1")
    url.searchParams.set("mode", theme.mode)
    url.searchParams.set("primary", theme.primary)
    url.searchParams.set("secondary", theme.secondary)
    url.searchParams.set("bg", theme.bg)
    url.searchParams.set("surface", theme.surface)
    url.searchParams.set("action", theme.action)
    url.searchParams.set("radius", String(theme.radius))
    url.searchParams.set("glass", String(theme.glass))
    url.searchParams.set("fontHeading", theme.fontHeading)
    url.searchParams.set("fontBody", theme.fontBody)
    if (theme.hideBranding) url.searchParams.set("hideBranding", "1")
    return url.toString()
  }, [competition.id, targetOrgKey, webBase])

  useEffect(() => {
    setReady(false)
    setAuthError(null)
    activeFrameOriginRef.current = targetOrigin
    onEmbedSrcChange(initialEmbedSrc)
  }, [initialEmbedSrc, targetOrigin, onEmbedSrcChange])

  const postToIframe = (payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    win.postMessage(payload, activeFrameOriginRef.current)
    onIframeMessage("host -> embed", String(payload.type ?? "unknown"), payload)
  }

  useEffect(() => {
    if (!ready) return
    postToIframe({ type: "rc:embed:theme", theme })
  }, [ready, theme])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (targetOrigin !== "*" && !isAllowedEmbedOrigin(event.origin, webBase)) return
      if (event.source !== iframeRef.current?.contentWindow) return
      if (typeof event.data !== "object" || event.data === null) return
      const data = event.data as Record<string, unknown>
      if (typeof data.type !== "string" || !data.type.startsWith("rc:embed:")) return

      activeFrameOriginRef.current = event.origin
      onIframeMessage("embed -> host", data.type, data)

      if (data.type === "rc:embed:ready") {
        setReady(true)
        const nextAuthed = Boolean(data.authenticated)
        const nextSubject = typeof data.subject === "string" ? data.subject : null
        setAuthenticated(nextAuthed)
        setSubject(nextSubject)
        onReadyStateChange({ authenticated: nextAuthed, subject: nextSubject })
      } else if (data.type === "rc:embed:height" && typeof data.height === "number") {
        setIframeHeight(Math.max(480, Math.min(2400, data.height)))
      } else if (data.type === "rc:embed:session:cleared") {
        setAuthenticated(false)
        setSubject(null)
        onReadyStateChange({ authenticated: false, subject: null })
      } else if (data.type === "rc:embed:auth:error") {
        setAuthError(typeof data.message === "string" ? data.message : "Authentication failed inside embed.")
      }
    }

    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [targetOrigin, webBase, onIframeMessage, onReadyStateChange])

  const triggerPartnerSso = () => {
    setAuthError(null)
    postToIframe({
      type: "rc:embed:auth:sso",
      ...(sandboxOrgKey ? { orgKey: sandboxOrgKey } : {}),
    })
  }

  const resetSession = () => {
    setAuthError(null)
    postToIframe({ type: "rc:embed:session:reset" })
  }

  return (
    <div className="embed-view">
      <div className="embed-header">
        <div className="embed-title-group">
          <button type="button" className="tonal-btn" onClick={onBack} data-testid="embed-back-btn">
            <ArrowLeft size={14} /> Back
          </button>
          <div>
            <div className="embed-title">{competition.name ?? `Competition #${String(competition.id)}`}</div>
            <div className="embed-meta">
              {competition.organizationName ?? targetOrgKey}
              {ready ? (authenticated ? ` · Signed in${subject ? ` as ${subject}` : ""}` : " · Guest session") : " · Loading embed"}
            </div>
          </div>
        </div>
        <div className="embed-actions">
          <button
            type="button"
            className="tonal-btn primary"
            onClick={triggerPartnerSso}
            disabled={!ready || !sandboxOrgKey}
            data-testid="embed-sso-btn"
          >
            <KeyRound size={14} /> Sign in with {ssoLabel}
          </button>
          {authenticated ? (
            <button
              type="button"
              className="tonal-btn"
              onClick={resetSession}
              data-testid="embed-reset-btn"
            >
              <LogOut size={14} /> End session
            </button>
          ) : null}
          <a
            className="tonal-btn"
            href={initialEmbedSrc.replace(/\?noLayout=1.*/, "")}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={14} /> Open full page
          </a>
        </div>
      </div>

      {authError ? (
        <div className="error-banner" role="alert">
          {authError}
        </div>
      ) : null}

      <div className="embed-frame-shell">
        <iframe
          ref={iframeRef}
          title={competition.name ?? "Rally Cry competition"}
          src={initialEmbedSrc}
          style={{ height: `${String(iframeHeight)}px` }}
          allow="clipboard-write"
          data-testid="rc-competition-iframe"
        />
      </div>
    </div>
  )
}
