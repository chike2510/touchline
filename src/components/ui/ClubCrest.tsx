"use client";
import { useState } from "react";

export function ClubCrest({
  clubId, abbreviation, color, size = 40, className = "",
}: {
  clubId: string | undefined; abbreviation: string | undefined; color: string | undefined;
  size?: number; className?: string;
}) {
  const [failed, setFailed] = useState(false);
  // League JSON ids don't all match logo filenames on disk.
  const LOGO_ALIASES: Record<string, string> = {
    "club-leeds-united": "club-leeds",
    "club-nottm-forest": "club-nottingham-forest",
    "club-coventry": "club-coventry-city",
  };
  // Only request crests that actually ship in public/logos — every other
  // club (all the new European leagues, Championship) gets the coloured
  // abbreviation badge straight away, no 404 first.
  const KNOWN_LOGOS = new Set([
    "club-arsenal", "club-aston-villa", "club-bournemouth", "club-brentford",
    "club-brighton", "club-chelsea", "club-coventry-city", "club-crystal-palace",
    "club-everton", "club-fulham", "club-hull-city", "club-ipswich", "club-leeds",
    "club-liverpool", "club-man-city", "club-man-united", "club-newcastle",
    "club-nottingham-forest", "club-sunderland", "club-tottenham",
  ]);
  const logoId = clubId ? (LOGO_ALIASES[clubId] ?? clubId) : undefined;
  const src = logoId && KNOWN_LOGOS.has(logoId) ? `/logos/${logoId}.png` : undefined;

  if (!src || failed) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center rounded-card font-bold text-white ${className}`}
        style={{ width: size, height: size, backgroundColor: color ?? "#E51E2B", fontSize: size * 0.32 }}
      >
        {abbreviation ?? "?"}
      </div>
    );
  }

  // eslint-disable-next-line @next/next/no-img-element
  return (
    <img
      src={src}
      alt={abbreviation ?? "Club crest"}
      width={size}
      height={size}
      className={`shrink-0 rounded-card object-contain ${className}`}
      onError={() => setFailed(true)}
    />
  );
}
