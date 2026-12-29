import React from "react";

interface ArtProps {
  className?: string;
  size?: number;
}

export const SyndicateCrest: React.FC<ArtProps> = ({ className = "", size = 40 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="crestGold" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#f5d589" />
        <stop offset="50%" stopColor="#e2b659" />
        <stop offset="100%" stopColor="#9e762a" />
      </linearGradient>
      <linearGradient id="crestBg" x1="32" y1="4" x2="32" y2="60" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#191e2b" />
        <stop offset="100%" stopColor="#090b10" />
      </linearGradient>
    </defs>
    <path
      d="M32 4L56 14V32C56 46.5 45.6 56.8 32 60C18.4 56.8 8 46.5 8 32V14L32 4Z"
      fill="url(#crestBg)"
      stroke="url(#crestGold)"
      strokeWidth="2.2"
    />
    {/* Noir skyline silhouette */}
    <path
      d="M15 41V27H20V21H25V41M26 41V16H33V24H37V41M38 41V20H44V29H49V41"
      fill="#10131c"
      stroke="url(#crestGold)"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    {/* Fedora brim & crimson star accent */}
    <path d="M18 44H46" stroke="url(#crestGold)" strokeWidth="2" strokeLinecap="round" />
    <circle cx="32" cy="12" r="2.6" fill="#e03c52" />
    <path d="M23 49L32 53L41 49" stroke="url(#crestGold)" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const SkylineBannerArt: React.FC<{ className?: string }> = ({ className = "" }) => (
  <svg
    viewBox="0 0 800 130"
    fill="none"
    preserveAspectRatio="xMidYMax slice"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="skyGlow" x1="400" y1="0" x2="400" y2="130" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#e2b659" stopOpacity="0.16" />
        <stop offset="65%" stopColor="#e03c52" stopOpacity="0.06" />
        <stop offset="100%" stopColor="#08090d" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="towerStroke" x1="0" y1="0" x2="800" y2="0" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#e2b659" stopOpacity="0.05" />
        <stop offset="50%" stopColor="#e2b659" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#e2b659" stopOpacity="0.05" />
      </linearGradient>
    </defs>
    <ellipse cx="400" cy="115" rx="340" ry="70" fill="url(#skyGlow)" />
    <path
      d="M0 130V96H48V64H82V84H116V48H154V72H184V34H224V66H258V52H296V80H330V22H374V56H412V16H456V50H492V38H534V74H568V44H608V68H644V30H684V62H722V86H758V58H800V130Z"
      fill="#0c0f17"
      stroke="url(#towerStroke)"
      strokeWidth="1.2"
    />
    {/* Subtle lit windows */}
    <g fill="#e2b659" opacity="0.45">
      <rect x="196" y="46" width="5" height="5" rx="1" />
      <rect x="206" y="46" width="5" height="5" rx="1" />
      <rect x="344" y="34" width="5" height="5" rx="1" />
      <rect x="354" y="44" width="5" height="5" rx="1" />
      <rect x="424" y="28" width="6" height="5" rx="1" />
      <rect x="436" y="28" width="6" height="5" rx="1" />
      <rect x="424" y="38" width="6" height="5" rx="1" />
      <rect x="580" y="54" width="5" height="5" rx="1" />
      <rect x="656" y="42" width="5" height="5" rx="1" />
    </g>
    <circle cx="434" cy="14" r="2.2" fill="#e03c52" />
  </svg>
);

export const HitmanArt: React.FC<ArtProps> = ({ className = "", size = 56 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <radialGradient id="hitmanGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#e03c52" stopOpacity="0.28" />
        <stop offset="100%" stopColor="#0d1018" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="14" fill="#10131d" stroke="#e03c52" strokeOpacity="0.45" strokeWidth="1.4" />
    <circle cx="32" cy="32" r="22" fill="url(#hitmanGlow)" />
    {/* Crosshair */}
    <circle cx="32" cy="30" r="16" stroke="#e03c52" strokeWidth="1.5" strokeDasharray="4 3" />
    <path d="M32 9V17M32 43V51M11 30H19M45 30H53" stroke="#e03c52" strokeWidth="1.6" strokeLinecap="round" />
    {/* Trenchcoat & Fedora silhouette */}
    <path d="M22 25H42L39 19H25L22 25Z" fill="#e2b659" />
    <path d="M18 26H46" stroke="#f5d589" strokeWidth="2" strokeLinecap="round" />
    <path d="M21 52L25 33H39L43 52H21Z" fill="#1c2233" stroke="#e2b659" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M32 33V46" stroke="#e03c52" strokeWidth="1.6" />
  </svg>
);

export const ThugArt: React.FC<ArtProps> = ({ className = "", size = 56 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <radialGradient id="thugGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#e2b659" stopOpacity="0.26" />
        <stop offset="100%" stopColor="#0d1018" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="14" fill="#10131d" stroke="#e2b659" strokeOpacity="0.45" strokeWidth="1.4" />
    <circle cx="32" cy="32" r="22" fill="url(#thugGlow)" />
    {/* Street enforcer jacket + cap + crossed bat/brass motif */}
    <path d="M15 47L49 17" stroke="#e2b659" strokeWidth="3.2" strokeLinecap="round" />
    <path d="M44 14L52 21" stroke="#f5d589" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M21 26C21 20 26 17 32 17C38 17 43 20 43 26V31H21V26Z" fill="#1c2233" stroke="#e2b659" strokeWidth="1.6" />
    <path d="M18 31H46" stroke="#e2b659" strokeWidth="2" strokeLinecap="round" />
    <path d="M22 50L25 36H39L42 50H22Z" fill="#181d2b" stroke="#f5d589" strokeWidth="1.4" strokeLinejoin="round" />
    <circle cx="28" cy="25" r="1.5" fill="#e2b659" />
    <circle cx="36" cy="25" r="1.5" fill="#e2b659" />
  </svg>
);

export const BodyguardArt: React.FC<ArtProps> = ({ className = "", size = 56 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <radialGradient id="bgGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#2fd08a" stopOpacity="0.24" />
        <stop offset="100%" stopColor="#0d1018" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="14" fill="#10131d" stroke="#2fd08a" strokeOpacity="0.45" strokeWidth="1.4" />
    <circle cx="32" cy="32" r="22" fill="url(#bgGlow)" />
    {/* Armored hexagonal shield */}
    <path
      d="M32 11L49 18V33C49 43.5 41.6 50.8 32 54C22.4 50.8 15 43.5 15 33V18L32 11Z"
      fill="#18212d"
      stroke="#2fd08a"
      strokeWidth="2"
    />
    <path
      d="M32 17L43 22V32C43 39.2 38.2 44.5 32 47C25.8 44.5 21 39.2 21 32V22L32 17Z"
      fill="#101620"
      stroke="#e2b659"
      strokeWidth="1.3"
    />
    <path d="M26 32L30 36L39 27" stroke="#2fd08a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const ScoutEyeArt: React.FC<ArtProps> = ({ className = "", size = 28 }) => (
  <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
    <path
      d="M4 18C7.5 11.5 12.4 8.5 18 8.5C23.6 8.5 28.5 11.5 32 18C28.5 24.5 23.6 27.5 18 27.5C12.4 27.5 7.5 24.5 4 18Z"
      fill="#121723"
      stroke="#e2b659"
      strokeWidth="1.8"
    />
    <circle cx="18" cy="18" r="5.5" stroke="#2fd08a" strokeWidth="1.8" />
    <circle cx="18" cy="18" r="2.2" fill="#e2b659" />
    <path d="M18 4V7M18 29V32" stroke="#e2b659" strokeOpacity="0.6" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

export const VaultArt: React.FC<ArtProps> = ({ className = "", size = 26 }) => (
  <svg width={size} height={size} viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
    <rect x="4" y="5" width="28" height="26" rx="6" fill="#101820" stroke="#2fd08a" strokeWidth="1.8" />
    <circle cx="18" cy="18" r="7" stroke="#e2b659" strokeWidth="1.8" />
    <circle cx="18" cy="18" r="2.2" fill="#2fd08a" />
    <path d="M18 11V14M18 22V25M11 18H14M22 18H25" stroke="#e2b659" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const ShieldArt: React.FC<ArtProps> = ({ className = "", size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 2.5L20 6V12.5C20 17.4 16.5 20.8 12 22C7.5 20.8 4 17.4 4 12.5V6L12 2.5Z"
      fill="currentColor"
      fillOpacity="0.16"
      stroke="currentColor"
      strokeWidth="1.8"
    />
    <path d="M9 12L11.2 14.2L15.5 9.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const ClockArt: React.FC<ArtProps> = ({ className = "", size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
    <path d="M12 7V12L15.5 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const AttackBadgeArt: React.FC<{ method: "drive_by" | "hack" | "invade_hq"; size?: number }> = ({
  method,
  size = 24,
}) => {
  if (method === "drive_by") {
    return (
      <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="24" height="24" rx="7" fill="#1b1a14" stroke="#e2b659" strokeWidth="1.4" />
        <path d="M6 16H22L20 11H10L6 16Z" stroke="#e2b659" strokeWidth="1.6" strokeLinejoin="round" />
        <circle cx="10" cy="18.5" r="2" fill="#e2b659" />
        <circle cx="18" cy="18.5" r="2" fill="#e2b659" />
      </svg>
    );
  }
  if (method === "hack") {
    return (
      <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="24" height="24" rx="7" fill="#101c1c" stroke="#2fd08a" strokeWidth="1.4" />
        <path d="M10 11L7 14L10 17M18 11L21 14L18 17M15.5 9.5L12.5 18.5" stroke="#2fd08a" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="24" height="24" rx="7" fill="#211217" stroke="#e03c52" strokeWidth="1.4" />
      <path d="M14 6L21 10V17L14 22L7 17V10L14 6Z" stroke="#e03c52" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M14 10V18M10 14H18" stroke="#e03c52" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
};
