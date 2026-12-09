import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { KeyRound, LogOut } from "lucide-react"
import type { EmbedAuthState, EmbedSsoMessage, EmbedTheme, PartnerCompetitionSummary, PostMessageLogEntry } from "../shared/types"

export function embedTargetOrigin(webBase: string): string | null {
  try {
    const url = new URL(webBase)
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null
    return url.origin
  } catch {
    return null
  }
}

export function isAllowedEmbedOrigin(origin: string, webBase: string): boolean {
  try {
    if (!embedTargetOrigin(webBase) || !embedTargetOrigin(origin)) return false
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
  hidden: boolean
  authenticated: boolean
  sessionActionsTarget: HTMLDivElement | null
  onIframeMessage: (direction: PostMessageLogEntry["direction"], type: string, payload: unknown) => void
  onEmbedSrcChange: (url: string) => void
  onReadyStateChange: (state: EmbedAuthState) => void
}

export function CompetitionEmbedFrame({
  competition,
  webBase,
  sandboxOrgKey,
  ssoLabel,
  theme,
  hidden,
  authenticated,
  sessionActionsTarget,
  onIframeMessage,
  onEmbedSrcChange,
  onReadyStateChange,
}: CompetitionEmbedFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const retiredFrameRef = useRef<Window | null>(null)
  const lastSentTheme = useRef<EmbedTheme | null>(null)
  const [frameVersion, setFrameVersion] = useState(0)
  const [ready, setReady] = useState(false)
  const [showFrameFallback, setShowFrameFallback] = useState(false)
  const [contentHeight, setContentHeight] = useState<number>()
  const [authError, setAuthError] = useState<string | null>(null)

  const targetOrgKey = competition.organizationKey ?? sandboxOrgKey ?? ""
  const targetOrigin = embedTargetOrigin(webBase)
  const activeFrameOriginRef = useRef<string | null>(targetOrigin)

  const initialEmbedSrc = useMemo(() => {
    if (!targetOrigin) return null
    const url = new URL(webBase)
    const path = targetOrgKey
      ? `/${encodeURIComponent(targetOrgKey)}/competition/${String(competition.id)}`
      : `/competition/${String(competition.id)}`
    url.pathname = `${url.pathname.replace(/\/+$/, "")}${path}`
    url.searchParams.set("noLayout", "1")
    url.searchParams.set("embed", "1")
    url.searchParams.set("fitContent", "1")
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
  }, [competition.id, targetOrgKey, webBase, targetOrigin])

  useEffect(() => {
    setReady(false)
    setAuthError(null)
    setContentHeight(undefined)
    lastSentTheme.current = null
    activeFrameOriginRef.current = targetOrigin
    onEmbedSrcChange(initialEmbedSrc ?? "")
  }, [initialEmbedSrc, targetOrigin, onEmbedSrcChange])

  useEffect(() => {
    setShowFrameFallback(false)
    if (!initialEmbedSrc) return
    const timeout = window.setTimeout(() => setShowFrameFallback(true), 8000)
    return () => window.clearTimeout(timeout)
  }, [initialEmbedSrc, frameVersion])

  const postToIframe = useCallback((payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow
    const origin = activeFrameOriginRef.current
    if (!win || !targetOrigin || !origin || !isAllowedEmbedOrigin(origin, webBase)) return
    win.postMessage(payload, origin)
    onIframeMessage("host -> embed", String(payload.type ?? "unknown"), payload)
  }, [onIframeMessage, targetOrigin, webBase])

  const sendTheme = useCallback(() => {
    if (lastSentTheme.current === theme) return
    lastSentTheme.current = theme
    postToIframe({ type: "rc:embed:theme", theme, hostSignIn: Boolean(sandboxOrgKey) })
  }, [postToIframe, sandboxOrgKey, theme])

  useEffect(() => {
    if (ready) sendTheme()
  }, [ready, sendTheme])

  useEffect(() => {
    const frame = iframeRef.current
    const stage = frame?.closest(".main-stage")
    if (!frame || !stage || !ready || !contentHeight || hidden) return

    let request = 0
    let lastTop = -1
    let lastBottom = -1
    const updateViewport = () => {
      request = 0
      const viewport = stage.getBoundingClientRect()
      const bounds = frame.getBoundingClientRect()
      const top = Math.max(0, Math.round(viewport.top - bounds.top))
      const bottom = Math.max(0, Math.round(bounds.bottom - viewport.bottom))
      if (top + bottom >= bounds.height || (top === lastTop && bottom === lastBottom)) return
      lastTop = top
      lastBottom = bottom
      postToIframe({ type: "rc:embed:viewport", top, bottom })
    }
    const scheduleViewport = () => {
      if (!request) request = window.requestAnimationFrame(updateViewport)
    }
    stage.addEventListener("scroll", scheduleViewport, { passive: true })
    const observer = new ResizeObserver(scheduleViewport)
    observer.observe(stage)
    observer.observe(frame)
    scheduleViewport()
    return () => {
      stage.removeEventListener("scroll", scheduleViewport)
      observer.disconnect()
      window.cancelAnimationFrame(request)
    }
  }, [contentHeight, hidden, postToIframe, ready])

  const triggerPartnerSso = useCallback(() => {
    if (!sandboxOrgKey) return
    setAuthError(null)
    setContentHeight(undefined)
    lastSentTheme.current = null
    const message: EmbedSsoMessage = { type: "rc:embed:auth:sso" }
    postToIframe({ ...message })
  }, [postToIframe, sandboxOrgKey])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!targetOrigin || !isAllowedEmbedOrigin(event.origin, webBase)) return
      if (event.source !== iframeRef.current?.contentWindow) return
      if (typeof event.data !== "object" || event.data === null) return
      const data = event.data as Record<string, unknown>
      if (typeof data.type !== "string" || !data.type.startsWith("rc:embed:")) return
      if (event.source === retiredFrameRef.current && data.type !== "rc:embed:session:cleared") return
      if (["rc:embed:ready", "rc:embed:auth:request", "rc:embed:height"].includes(data.type)
        && data.competitionId !== competition.id) return

      activeFrameOriginRef.current = event.origin
      onIframeMessage("embed -> host", data.type, data)

      if (data.type === "rc:embed:ready") {
        setReady(true)
        const nextAuthed = Boolean(data.authenticated)
        const nextSubject = typeof data.subject === "string" ? data.subject : null
        onReadyStateChange({ authenticated: nextAuthed, subject: nextSubject })
        sendTheme()
      } else if (data.type === "rc:embed:session:cleared") {
        retiredFrameRef.current = iframeRef.current?.contentWindow ?? null
        lastSentTheme.current = null
        onReadyStateChange({ authenticated: false, subject: null })
        setReady(false)
        setContentHeight(undefined)
        setFrameVersion((version) => version + 1)
      } else if (data.type === "rc:embed:auth:request" && !hidden && !authenticated) {
        triggerPartnerSso()
      } else if (data.type === "rc:embed:auth:error") {
        setAuthError(typeof data.message === "string" ? data.message : "Authentication failed inside embed.")
      } else if (data.type === "rc:embed:height" && typeof data.height === "number" && Number.isFinite(data.height)) {
        setContentHeight(Math.min(32000, Math.max(240, data.height)))
      }
    }

    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [competition.id, targetOrigin, webBase, onIframeMessage, onReadyStateChange, sendTheme, authenticated, hidden, triggerPartnerSso])

  const resetSession = () => {
    retiredFrameRef.current = iframeRef.current?.contentWindow ?? null
    setReady(false)
    setShowFrameFallback(false)
    setAuthError(null)
    postToIframe({ type: "rc:embed:session:reset" })
  }

  if (!initialEmbedSrc) {
    return (
      <div className="embed-view" hidden={hidden}>
        <div className="error-banner" role="alert">Invalid Rally Cry web base. Use an HTTP or HTTPS URL.</div>
      </div>
    )
  }

  return (
    <div className="embed-view" hidden={hidden}>
      {sessionActionsTarget ? createPortal(
        authenticated ? (
          <button
            type="button"
            className="tonal-btn"
            onClick={resetSession}
            disabled={!ready}
            data-testid="embed-reset-btn"
          >
            <LogOut size={14} /> End session
          </button>
        ) : (
          <button
            type="button"
            className="tonal-btn primary"
            onClick={triggerPartnerSso}
            disabled={!ready || !sandboxOrgKey || hidden}
            data-testid="embed-sso-btn"
          >
            <KeyRound size={14} /> Sign in with {ssoLabel}
          </button>
        ),
        sessionActionsTarget,
      ) : null}

      {authError ? (
        <div className="error-banner" role="alert">
          {authError}
        </div>
      ) : null}

      <div className="embed-frame-shell" aria-busy={!ready && !showFrameFallback}>
        {!ready && !showFrameFallback ? <div className="embed-loading" role="status">Loading competition…</div> : null}
        <iframe
          key={frameVersion}
          ref={iframeRef}
          title={competition.name ?? "Rally Cry competition"}
          src={initialEmbedSrc}
          className={!ready && !showFrameFallback ? "embed-frame-loading" : undefined}
          style={{ colorScheme: theme.mode, height: ready ? contentHeight : undefined }}
          onLoad={() => {
            lastSentTheme.current = null
          }}
          allow="clipboard-write"
          data-testid="rc-competition-iframe"
        />
      </div>
    </div>
  )
}
