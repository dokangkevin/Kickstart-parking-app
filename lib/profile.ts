import type { UserProfile } from "./types";

export function profileFirstName(profile: UserProfile) {
  const first = profile.firstName.trim();
  if (first) return first;
  const emailName = profile.email.split("@")[0]?.replace(/[._-]+/g, " ").trim();
  return emailName ? emailName.split(/\s+/)[0] : "Account";
}

export function profileDisplayName(profile: UserProfile) {
  return [profileFirstName(profile), profile.lastName.trim()].filter(Boolean).join(" ");
}

export function profileInitials(profile: UserProfile) {
  const parts = profileDisplayName(profile).split(/\s+/).filter(Boolean);
  return `${parts[0]?.[0] || "A"}${parts.length > 1 ? parts.at(-1)?.[0] || "" : ""}`.toUpperCase();
}
