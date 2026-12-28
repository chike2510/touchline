"use client";

import { useMemo, useState } from "react";

// Only these player photos actually ship in public/players — requesting a
// guessed path for everyone else produced a 404 per player (console noise
// and wasted requests, painful offline). Everyone else gets a clean
// initials avatar instead of a network request.
const KNOWN_PHOTOS = new Set([
  "altay-bayindir", "amad-diallo", "ayden-heaven", "benjamin-sesko",
  "bruno-fernandes", "bryan-mbeumo", "diego-leon", "diogo-dalot",
  "harry-maguire", "joshua-zirkzee", "kobbie-mainoo", "leny-yoro",
  "lisandro-martinez", "luke-shaw", "manuel-ugarte", "marcus-rashford",
  "mason-mount", "matheus-cunha", "matthijs-de-ligt", "noussair-mazraoui",
  "patrick-dorgu", "senne-lammens", "toby-collyer",
]);

function slugify(s: string) {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const AVATAR_HUES = [210, 160, 265, 20, 340, 45, 190, 120];

export function PlayerPhoto({
  firstName,
  lastName,
  leagueId,
  clubId,
  size = 40,
  className = "",
}: {
  firstName: string;
  lastName: string;
  leagueId: string;
  clubId: string;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const slug = slugify(`${firstName} ${lastName}`);
  const hasPhoto = clubId === "club-man-united" && KNOWN_PHOTOS.has(slug);
  const src = useMemo(
    () => (hasPhoto ? `/players/${leagueId}/${clubId}/${slug}.png` : null),
    [hasPhoto, leagueId, clubId, slug]
  );

  if (!src || failed) {
    const initials = `${firstName[0] ?? ""}${lastName[0] ?? ""}`.toUpperCase();
    let hash = 0;
    for (let i = 0; i < slug.length; i++) hash = (Math.imul(31, hash) + slug.charCodeAt(i)) | 0;
    const hue = AVATAR_HUES[Math.abs(hash) % AVATAR_HUES.length]!;
    return (
      <div
        aria-hidden
        className={`flex shrink-0 items-center justify-center rounded-full font-bold text-white ${className}`}
        style={{
          width: size, height: size, fontSize: Math.max(8, size * 0.36),
          background: `linear-gradient(135deg, hsl(${hue} 55% 38%), hsl(${(hue + 40) % 360} 55% 26%))`,
        }}
      >
        {initials}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={`${firstName} ${lastName}`}
      width={size}
      height={size}
      className={`shrink-0 rounded-full object-cover ${className}`}
      onError={() => setFailed(true)}
    />
  );
}
