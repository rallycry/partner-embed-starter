import { ChevronRight, Search, Trophy } from "lucide-react"
import type { LinkedOrganization, PartnerCompetitionSummary } from "../shared/types"

interface CompetitionDiscoveryProps {
  connected: boolean
  loading: boolean
  error: string | null
  competitions: PartnerCompetitionSummary[]
  search: string
  onSearchChange: (value: string) => void
  stateFilter: string
  gameFilter: string
  onGameFilterChange: (value: string) => void
  sortBy: "featured" | "name"
  onSortByChange: (value: "featured" | "name") => void
  orgFilter: string
  onOrgFilterChange: (value: string) => void
  linkedOrganizations: LinkedOrganization[]
  ownOrgKey: string | null
  ownOrgName: string | null
  onSelectCompetition: (competition: PartnerCompetitionSummary) => void
}

function artworkFor(comp: PartnerCompetitionSummary): string | null {
  return comp.bannerImage || comp.cardImage || comp.game?.image || null
}

function formatStateLabel(state: string): string {
  return state
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

export function CompetitionDiscovery({
  connected,
  loading,
  error,
  competitions,
  search,
  onSearchChange,
  stateFilter,
  gameFilter,
  onGameFilterChange,
  sortBy,
  onSortByChange,
  onSelectCompetition,
}: CompetitionDiscoveryProps) {
  if (!connected) {
    return (
      <div className="empty-state" data-testid="discovery-disconnected">
        <Trophy size={32} className="muted-icon" />
        <h2>Connect a Rally Cry sandbox</h2>
        <p>
          Paste an <code>rc_connect_</code> setup code above to verify credentials, register your origin and OIDC
          issuer, and list linked tournaments.
        </p>
      </div>
    )
  }

  const gameOptions = Array.from(
    new Map(
      competitions
        .filter((comp): comp is PartnerCompetitionSummary & { game: NonNullable<PartnerCompetitionSummary["game"]> } =>
          Boolean(comp.game?.name),
        )
        .map((comp) => [String(comp.game.id), { id: String(comp.game.id), name: comp.game.name ?? "Game" }]),
    ).values(),
  )

  const filtered = competitions.filter((comp) => {
    if (stateFilter && comp.state !== stateFilter) return false
    if (gameFilter && String(comp.game?.id ?? "") !== gameFilter) return false
    return true
  })

  const sorted =
    sortBy === "name"
      ? [...filtered].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))
      : filtered

  const showHero = sorted.length > 0 && !search.trim() && !gameFilter
  const featured = showHero ? sorted[0] : null
  const gridItems = featured ? sorted.slice(1) : sorted

  return (
    <div className="discovery-view">
      <div className="discovery-hero-head">
        <h1 className="discovery-headline">
          Discover {String(sorted.length)} {sorted.length === 1 ? "competition" : "competitions"} available
        </h1>
        <div className="search-wrap centered">
          <Search size={15} className="search-icon" />
          <input
            className="search-input"
            type="search"
            placeholder="Search competition"
            data-testid="discovery-search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>

      <div className="game-strip-bar">
        <div className="game-strip" role="tablist" aria-label="Filter by game">
          <button
            type="button"
            className={`game-pill${gameFilter === "" ? " active" : ""}`}
            onClick={() => onGameFilterChange("")}
          >
            All Games
          </button>
          {gameOptions.map((game) => (
            <button
              key={game.id}
              type="button"
              className={`game-pill${gameFilter === game.id ? " active" : ""}`}
              onClick={() => onGameFilterChange(game.id)}
            >
              {game.name}
            </button>
          ))}
        </div>

        <label className="sort-inline">
          <span>Sort by:</span>
          <select
            className="sort-select"
            value={sortBy}
            onChange={(e) => onSortByChange(e.target.value as "featured" | "name")}
          >
            <option value="featured">Featured</option>
            <option value="name">Name</option>
          </select>
        </label>
      </div>

      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="comp-grid">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="comp-card skeleton" />
          ))}
        </div>
      ) : sorted.length === 0 ? (
        <div className="empty-state">
          <p>No active listed competitions matched your filter.</p>
        </div>
      ) : (
        <div className="discovery-results" data-testid="competition-list">
          {featured ? (
            <button
              type="button"
              className="featured-comp-card"
              data-testid={`comp-card-${String(featured.id)}`}
              onClick={() => onSelectCompetition(featured)}
            >
              <div className="featured-art">
                {artworkFor(featured) ? (
                  <img src={artworkFor(featured)!} alt={featured.name ?? "Competition banner"} />
                ) : (
                  <div className="art-fallback">
                    <Trophy size={32} />
                  </div>
                )}
              </div>
              <div className="featured-body">
                <h2 className="featured-title">{featured.name ?? `Competition #${String(featured.id)}`}</h2>
                <div className="comp-meta-line">
                  <span>{formatStateLabel(featured.state)}</span>
                  {featured.game?.name ? <span>{featured.game.name}</span> : null}
                </div>
                <p className="featured-desc">
                  {featured.description?.trim() ||
                    "Open the embedded single-page tournament experience with live brackets, registration, and OIDC sign-in."}
                </p>
                <div className="featured-foot">
                  <span className="pill">{featured.organizationName ?? featured.organizationKey ?? "Org"}</span>
                  <span className="open-cue">
                    Open single-page embed <ChevronRight size={14} />
                  </span>
                </div>
              </div>
            </button>
          ) : null}

          {gridItems.length > 0 ? (
            <div className="comp-grid">
              {gridItems.map((comp) => {
                const art = artworkFor(comp)
                return (
                  <button
                    key={comp.id}
                    type="button"
                    className="comp-card"
                    data-testid={`comp-card-${String(comp.id)}`}
                    onClick={() => onSelectCompetition(comp)}
                  >
                    <div className="comp-card-media">
                      {art ? (
                        <img src={art} alt={comp.name ?? "Competition cover"} />
                      ) : (
                        <div className="art-fallback">
                          <Trophy size={26} />
                        </div>
                      )}
                      <span className="media-pill">{comp.organizationName ?? comp.organizationKey ?? "Org"}</span>
                    </div>
                    <div className="comp-card-body">
                      <div className="comp-meta-line">
                        <span>{formatStateLabel(comp.state)}</span>
                        {comp.game?.name ? <span>{comp.game.name}</span> : null}
                      </div>
                      <div className="comp-card-title">{comp.name ?? `Competition #${String(comp.id)}`}</div>
                      <div className="comp-card-foot">
                        <span>Open embed</span>
                        <ChevronRight size={14} />
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
