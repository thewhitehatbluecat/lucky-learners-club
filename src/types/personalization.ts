export const PROFILE_LIMITS = { about: 2500, resume: 18000, certifications: 2500, skills: 2500, hobbies: 2000, goals: 2500, preferences: 2500 } as const;
export type ProfileFields = { -readonly [K in keyof typeof PROFILE_LIMITS]: string };
export type PersonalizationProfile = ProfileFields & { iconDataUrl: string; enabled: boolean; allowCloud: boolean; updatedAt: string | null };
export function emptyProfile(): PersonalizationProfile {
  return { about: "", resume: "", certifications: "", skills: "", hobbies: "", goals: "", preferences: "", iconDataUrl: "", enabled: false, allowCloud: false, updatedAt: null };
}
