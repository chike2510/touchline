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
  const src = clubId ? `/logos/${LOGO_ALIASES[clubId] ?? clubId}.png` : undefined;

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
