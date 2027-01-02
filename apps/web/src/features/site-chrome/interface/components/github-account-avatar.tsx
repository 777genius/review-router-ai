"use client";

import { useState, type ReactNode } from "react";

type GitHubAccountAvatarProps = {
  readonly avatarUrl?: string | null | undefined;
  readonly login: string;
  readonly size?: "sm" | "md" | "profile";
  readonly className?: string;
  readonly altText?: string | undefined;
  readonly fallback?: ReactNode;
};

const sizeClasses = {
  sm: "h-7 w-7 rounded-xl",
  md: "h-10 w-10 rounded-2xl",
  profile: "h-8 w-8 rounded-2xl",
} as const;

export function GitHubAccountAvatar({
  avatarUrl,
  login,
  size = "sm",
  className = "",
  altText,
  fallback,
}: GitHubAccountAvatarProps): React.ReactElement | null {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  if (!avatarUrl) return null;
  const label = altText ?? `Avatar for ${login}`;

  return (
    <span
      className={[
        "grid shrink-0 place-items-center overflow-hidden border border-cyan-200/15 bg-white/[0.04] p-0.5 shadow-[0_0_24px_rgba(0,240,255,0.12)]",
        sizeClasses[size],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {brokenUrl === avatarUrl ? (
        (fallback ?? (
          <span
            role="img"
            aria-label={label}
            className="font-mono text-xs font-bold uppercase text-cyan-100"
          >
            {login.slice(0, 1)}
          </span>
        ))
      ) : (
        <img
          src={avatarUrl}
          alt={label}
          className="h-full w-full rounded-[inherit] object-cover"
          draggable={false}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBrokenUrl(avatarUrl)}
          // An image that failed before hydration never reports it: ask again.
          ref={(image) => {
            if (image?.complete && image.naturalWidth === 0)
              image.setAttribute("src", avatarUrl);
          }}
        />
      )}
    </span>
  );
}
