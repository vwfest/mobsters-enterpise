import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { formatUsdc, MAX_TURNS, PROJECT_NAME, RANK_TIER_SPECS, type RankTier } from "../engine/constants";
import type { FogOfWarView } from "../engine/gameEngine";
import type { GameplayPageKey, PageKey } from "../engine/router";
import { formatStrategyScore, isScoutIntelExpired } from "../engine/v2Rules";
import type { PresenceView } from "../engine/presence";
import { formatDuration } from "../engine/constants";

/* ---------------------------------------------------------------------------
 * Classic old-school layout chrome (presentation only).
 * Adds the promo tile row, the illustrated section header, the player's own
 * footer stat grid, and a public player-profile view built only from data the
 * viewer already has. No game logic, network calls or money math live here.
 * ------------------------------------------------------------------------- */

export type ClassicNav = (page: GameplayPageKey) => void;

/** Opens the public profile view for a syndicate by id and/or name. */
export type OpenProfile = (target: { id?: string | null; name: string }) => void;

const ProfileOpenerContext = createContext<OpenProfile | null>(null);

export const ProfileOpenerProvider = ProfileOpenerContext.Provider;

/** Default avatar: the owner's fedora skeleton mobster from the original 2016 art. */
export const PlayerAvatar: React.FC<{ tier?: number; size?: number; className?: string }> = ({
  tier,
  size = 28,
  className = "",
}) => (
  <img
    src="/art/classic-avatar.webp"
    alt=""
    aria-hidden="true"
    width={size}
    height={size}
    loading="lazy"
    decoding="async"
    className={`player-avatar${tier ? ` t${tier}` : ""}${className ? " " + className : ""}`}
  />
);

/**
 * Wraps a rendered syndicate name with the default avatar and, when a profile
 * opener is available, turns it into a button that opens the public profile.
 */
export const ProfileName: React.FC<{
  id?: string | null;
  name: string;
  tier?: number;
  avatar?: boolean;
  children: React.ReactNode;
}> = ({ id, name, tier, avatar = true, children }) => {
  const open = useContext(ProfileOpenerContext);
  return (
    <span className="profile-name-wrap">
      {avatar && <PlayerAvatar tier={tier} size={24} />}
      {open ? (
        <button
          type="button"
          className="profile-name-btn"
          onClick={(e) => {
            e.stopPropagation();
            open({ id, name });
          }}
          title={`View ${name}'s profile`}
          data-testid="profile-name-btn"
        >
          {children}
        </button>
      ) : (
        children
      )}
    </span>
  );
};

const PROMOS: Array<{ page: GameplayPageKey; kicker: string; title: string; sub: string; icon: string; tone: string }> = [
  { page: "bounties", kicker: "Round jackpot", title: "Bounties", sub: "Perks & prize pool", icon: "💰", tone: "gold" },
  { page: "rivals", kicker: "Hit back", title: "Revenge", sub: "12h revenge window", icon: "⚔", tone: "crimson" },
  { page: "rivals", kicker: "Find the disguise", title: "Bot Thief", sub: "Hidden among rivals", icon: "🎩", tone: "orange" },
  { page: "rivals", kicker: "Fog of war", title: "Scout", sub: "Reveal defense & vault", icon: "👁", tone: "teal" },
];

export const ClassicPromoTiles: React.FC<{ onNavigate: ClassicNav }> = ({ onNavigate }) => (
  <div className="classic-promos" aria-label="Quick actions" data-testid="classic-promos">
    {PROMOS.map((p) => (
      <button
        key={p.title}
        type="button"
        className={`classic-promo ${p.tone}`}
        onClick={() => onNavigate(p.page)}
      >
        <span className="classic-promo-icon" aria-hidden="true">{p.icon}</span>
        <span className="classic-promo-text">
          <span className="classic-promo-kicker">{p.kicker}</span>
          <span className="classic-promo-title">{p.title}</span>
          <span className="classic-promo-sub">{p.sub}</span>
        </span>
      </button>
    ))}
  </div>
);

const SECTION_COPY: Record<string, { title: string; quote: string; intro: string; tip: string }> = {
  hq: {
    title: "Headquarters",
    quote: "“Every empire starts with a vault.”",
    intro: "Your vault, crew and shield at a glance. Deposit Test USDC, lock what you want to protect, and watch the round clock.",
    tip: "Tip: locked cash cannot be stolen in a raid. Check How to Play for the full rules.",
  },
  crew: {
    title: "Hire Crew",
    quote: "“Muscle wins wars. Loyalty keeps the vault.”",
    intro: "Recruit Thugs, Hitmen and Bodyguards to raise your attack and defense power.",
    tip: "Tip: each unit costs turns plus a small Test USDC fee. Bodyguards guard your vault.",
  },
  rivals: {
    title: "Rivals",
    quote: "“Know your enemy before you pull the trigger.”",
    intro: "Pick a syndicate to scout or raid. One quiet rival may be the disguised Bot Thief.",
    tip: "Tip: scouting costs 0 turns and keeps your shield. Vaults stay hidden until scouted.",
  },
  bounties: {
    title: "Bounties",
    quote: "“The city pays those who deliver.”",
    intro: "Run a bounty for bonus turns or a +15% attack or defense perk.",
    tip: "Tip: bounties can be claimed once every 24 hours.",
  },
  live: {
    title: "Who's Online",
    quote: "“Keep tabs on who is working the streets.”",
    intro: "See which syndicates are active right now and review past attacks across the city.",
    tip: "Tip: vaults and defenses stay hidden under Fog of War. Tap a name to view a profile.",
  },
  guide: {
    title: "How to Play",
    quote: "“Learn the rules before the streets teach you.”",
    intro: "Turns, hiring, scouting, raids, revenge, ranks and the round jackpot explained.",
    tip: "Tip: this is a Stellar Testnet beta. Test USDC has no real value.",
  },
};

export const ClassicSectionHeader: React.FC<{ page: PageKey; onNavigate: ClassicNav }> = ({ page, onNavigate }) => {
  const copy = SECTION_COPY[page];
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [page]);
  if (!copy) return null;
  return (
    <section className="classic-section-head" aria-label={`${copy.title} overview`} data-testid="classic-section-head">
      <img
        src="/art/classic-mobster.webp"
        alt=""
        aria-hidden="true"
        className="classic-section-art"
        width={130}
        height={186}
        loading="lazy"
        decoding="async"
      />
      <div className="classic-section-copy">
        <h1 className="classic-section-title">{copy.title}</h1>
        <p className="classic-section-quote">{copy.quote}</p>
        <p className="classic-section-intro">
          {copy.intro}{" "}
          <button
            type="button"
            className="classic-more"
            aria-expanded={more}
            onClick={() => setMore((m) => !m)}
          >
            {more ? "− Less" : "+ More"}
          </button>
        </p>
        {more && (
          <p className="classic-section-tip">
            {copy.tip}{" "}
            {page !== "guide" && (
              <button type="button" className="classic-more" onClick={() => onNavigate("guide")}>
                How to Play →
              </button>
            )}
          </p>
        )}
      </div>
    </section>
  );
};

/** Footer stat grid: ONLY the signed-in player's own stats. */
export const ClassicOwnStats: React.FC<{ view: FogOfWarView; pending?: boolean }> = ({ view, pending }) => {
  const ent = view.myEnterprise;
  const rank = RANK_TIER_SPECS[view.myRankTier];
  const shieldLeft = Math.max(0, ent.protectionUntil - view.now);
  const dash = (v: string) => (pending ? "—" : v);
  const cells: Array<[string, string, string?]> = [
    ["Turns", dash(`${ent.turns.toLocaleString("en-US")}/${MAX_TURNS.toLocaleString("en-US")}`), "gold"],
    ["Vault", dash(formatUsdc(ent.cash)), "emerald"],
    ["Unlocked", dash(formatUsdc(view.myUnlockedCash))],
    ["Locked", dash(formatUsdc(ent.lockedCash)), "gold"],
    ["Thugs", dash(ent.thugs.toLocaleString("en-US"))],
    ["Hitmen", dash(ent.hitmen.toLocaleString("en-US"))],
    ["Bodyguards", dash(ent.bodyguards.toLocaleString("en-US"))],
    ["Power", dash(view.myEffectivePower.toLocaleString("en-US")), "crimson"],
    ["Attack", dash(view.myAttackPower.toLocaleString("en-US")), "crimson"],
    ["Defense", dash(view.myDefensePower.toLocaleString("en-US")), "emerald"],
    [
      "Shield",
      view.finalShieldsDown ? "Down: final 24h" : view.myProtectionActive ? formatDuration(shieldLeft) : "Exposed",
      view.myProtectionActive ? "emerald" : "crimson",
    ],
    ["Score", dash(formatStrategyScore(view.myStrategyScore ?? 0n)), "gold"],
    ["Rank", dash(`T${rank.tier} · ${rank.name}`), "gold"],
    ["Record", dash(`${ent.wins}W / ${ent.losses}L`)],
  ];
  return (
    <section className="classic-own-stats" aria-label="Your syndicate stats" data-testid="classic-own-stats">
      <div className="classic-own-wordmark">
        <span className="wordmark-silver">mobsters-</span>
        <span className="wordmark-crimson">enterprise</span>
        <span className="classic-own-sub"> · {ent.name}</span>
      </div>
      <dl className="classic-own-grid">
        {cells.map(([label, value, tone]) => (
          <div className="classic-own-cell" key={label}>
            <dt>{label}</dt>
            <dd className={tone ?? ""}>{value}</dd>
          </div>
        ))}
      </dl>
      <span hidden>{PROJECT_NAME}</span>
    </section>
  );
};

export interface PublicProfileData {
  id: string | null;
  name: string;
  tier: RankTier | null;
  isSelf: boolean;
  wins: number | null;
  losses: number | null;
  lastSeen: string | null;
  status: string | null;
  revengeUntil: number;
  shielded: boolean;
  /** Scout intel the viewer actually holds (never shown otherwise). */
  intel: { defensePower: number; cash: bigint } | null;
  inDirectory: boolean;
}

/**
 * Builds a PUBLIC profile from data already in the viewer's fog-of-war view.
 * Never reads another syndicate's vault, cash or crew: those exist only in
 * scout intel the viewer holds, and only while that intel is fresh.
 */
export function buildPublicProfile(
  view: FogOfWarView,
  presence: PresenceView | null,
  target: { id?: string | null; name: string },
  revengeExpiryByTarget?: Record<string, number>,
): PublicProfileData {
  const byId = target.id ? view.directory.find((d) => d.publicInfo.id === target.id) : undefined;
  const matches = view.directory.filter((d) => d.publicInfo.name === target.name);
  const entry = byId ?? (matches.length === 1 ? matches[0] : undefined);
  const isSelf = entry ? entry.isSelf || entry.publicInfo.id === view.myEnterprise.id : target.name === view.myEnterprise.name;
  const pres = presence?.entries.find((p) => (entry ? p.id === entry.publicInfo.id : false) || p.name === target.name);
  const intel =
    entry && !isSelf && entry.intel && !isScoutIntelExpired(entry.intel.revealedAt, view.now)
      ? { defensePower: entry.intel.defensePower, cash: entry.intel.cash }
      : null;
  const tier = (entry ? entry.publicInfo.rankTier : isSelf ? view.myRankTier : pres ? (pres.rankTier as RankTier) : null) ?? null;
  return {
    id: entry ? entry.publicInfo.id : null,
    name: entry ? entry.publicInfo.name : target.name,
    tier,
    isSelf,
    wins: entry ? entry.publicInfo.wins : isSelf ? view.myEnterprise.wins : null,
    losses: entry ? entry.publicInfo.losses : isSelf ? view.myEnterprise.losses : null,
    lastSeen: pres ? pres.activityLabel : null,
    status: pres ? pres.status : null,
    revengeUntil: entry && revengeExpiryByTarget ? revengeExpiryByTarget[entry.publicInfo.id] ?? 0 : 0,
    shielded: entry ? entry.protectionActive && !view.finalShieldsDown : false,
    intel,
    inDirectory: Boolean(entry),
  };
}

const Trophy: React.FC<{ lit: boolean }> = ({ lit }) => (
  <svg viewBox="0 0 48 48" width="40" height="40" aria-hidden="true" className={lit ? "classic-trophy lit" : "classic-trophy"}>
    <path d="M14 6h20v10a10 10 0 0 1-20 0V6z" fill="currentColor" />
    <path d="M14 9H8a6 6 0 0 0 6 9M34 9h6a6 6 0 0 1-6 9" fill="none" stroke="currentColor" strokeWidth="3" />
    <path d="M21 26h6v7h-6zM15 34h18v5H15z" fill="currentColor" />
  </svg>
);

export const PlayerProfileModal: React.FC<{
  profile: PublicProfileData | null;
  now: number;
  onClose: () => void;
  onGoToRival?: (id: string) => void;
}> = ({ profile, now, onClose, onGoToRival }) => {
  useEffect(() => {
    if (!profile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [profile, onClose]);
  const medals = useMemo(() => {
    if (!profile) return [];
    const wins = profile.wins ?? 0;
    const tier = profile.tier ?? 1;
    return [
      { label: "First Blood", count: wins >= 1 ? 1 : 0, lit: wins >= 1 },
      { label: "Raids Won", count: wins, lit: wins > 0 },
      { label: "Tier Reached", count: tier, lit: true },
      { label: "Don", count: tier >= 5 ? 1 : 0, lit: tier >= 5 },
    ];
  }, [profile]);
  if (!profile) return null;
  const rank = profile.tier ? RANK_TIER_SPECS[profile.tier] : null;
  const revengeLeft = Math.max(0, profile.revengeUntil - now);
  const canAct = !profile.isSelf && profile.inDirectory && profile.id && onGoToRival;
  return (
    <div className="modal-backdrop classic-profile-backdrop" role="dialog" aria-modal="true" aria-label={`${profile.name} profile`} onClick={onClose}>
      <div className="classic-profile" data-testid="player-profile" onClick={(e) => e.stopPropagation()}>
        <div className="classic-profile-actions" data-testid="profile-actions">
          {canAct && (
            <>
              <button type="button" className="classic-profile-link attack" onClick={() => onGoToRival!(profile.id!)} data-testid="profile-attack">⚔ Attack</button>
              <button type="button" className="classic-profile-link" onClick={() => onGoToRival!(profile.id!)} data-testid="profile-scout">👁 Scout</button>
              {revengeLeft > 0 && (
                <button type="button" className="classic-profile-link revenge" onClick={() => onGoToRival!(profile.id!)} data-testid="profile-revenge">
                  Revenge ({formatDuration(revengeLeft)})
                </button>
              )}
            </>
          )}
          <button type="button" className="classic-profile-link close" onClick={onClose} data-testid="profile-close">Close ✕</button>
        </div>

        <div className="classic-profile-cards">
          <div className="classic-profile-card classic-profile-art">
            <img src="/art/classic-mobster.webp" alt="Skeleton mobster" className="classic-profile-art-img" width={260} height={373} />
          </div>

          <div className="classic-profile-card classic-profile-main">
            <PlayerAvatar tier={profile.tier ?? undefined} size={84} className="classic-profile-avatar" />
            <h2 className="classic-profile-name" data-testid="profile-name">{profile.name}{profile.isSelf && <span className="tag gold">You</span>}</h2>
            {rank && <div className="classic-profile-rankline">Tier {rank.tier} · Syndicate Rank</div>}
            {rank && <div className={`classic-profile-badge t${rank.tier}`} data-testid="profile-rank-badge">{rank.name}</div>}
            <dl className="classic-profile-lines">
              {profile.wins !== null && (
                <div><dt>Raids won</dt><dd className="emerald">{profile.wins}</dd></div>
              )}
              {profile.losses !== null && (
                <div><dt>Raids lost</dt><dd className="crimson">{profile.losses}</dd></div>
              )}
              <div><dt>Last seen</dt><dd className="gold">{profile.lastSeen ?? "Unknown"}</dd></div>
              {!profile.isSelf && profile.inDirectory && (
                <div>
                  <dt>Shield</dt>
                  <dd>{profile.shielded ? "Protected (12h shield)" : "No active shield"}</dd>
                </div>
              )}
              {!profile.isSelf && revengeLeft > 0 && (
                <div><dt>Revenge</dt><dd className="crimson">Available · {formatDuration(revengeLeft)} left</dd></div>
              )}
              {profile.intel && (
                <>
                  <div data-testid="profile-scouted-intel"><dt>Scouted defense</dt><dd className="emerald">{profile.intel.defensePower}</dd></div>
                  <div><dt>Scouted vault</dt><dd className="emerald">{formatUsdc(profile.intel.cash)}</dd></div>
                </>
              )}
              {!profile.intel && !profile.isSelf && (
                <div className="classic-profile-fog" data-testid="profile-fog"><dt>Vault &amp; crew</dt><dd>Hidden (Fog of War)</dd></div>
              )}
            </dl>
          </div>

          <div className="classic-profile-card classic-profile-legend">
            <div className="classic-legend-kicker">Syndicate Rank</div>
            <div className={`classic-legend-tier t${profile.tier ?? 1}`}>T{profile.tier ?? "?"}</div>
            <div className="classic-legend-name">{rank ? rank.name : "Unranked"}</div>
            <div className="classic-legend-counters">
              <div><span>Won</span><strong>{profile.wins ?? "—"}</strong></div>
              <div><span>Lost</span><strong>{profile.losses ?? "—"}</strong></div>
            </div>
          </div>
        </div>

        <div className="classic-profile-medals" aria-label="Achievements" data-testid="profile-medals">
          {medals.map((m) => (
            <div className="classic-medal" key={m.label}>
              <Trophy lit={m.lit} />
              <strong>{m.count}</strong>
              <span>{m.label}</span>
            </div>
          ))}
        </div>

        <div className="classic-profile-statbar">
          <span>Rank <strong>{rank ? rank.name : "—"}</strong></span>
          <span>Record <strong>{profile.wins ?? "—"}W / {profile.losses ?? "—"}L</strong></span>
          <span>Last seen <strong>{profile.lastSeen ?? "Unknown"}</strong></span>
        </div>
      </div>
    </div>
  );
};

export function useProfileOpener() {
  const [target, setTarget] = useState<{ id?: string | null; name: string } | null>(null);
  const open = useCallback<OpenProfile>((t) => setTarget(t), []);
  const close = useCallback(() => setTarget(null), []);
  return { target, open, close };
}
