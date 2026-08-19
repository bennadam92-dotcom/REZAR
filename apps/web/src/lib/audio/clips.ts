/** Clips pré-rendus par version de configuration. Un clip manquant n'est
 *  jamais bloquant : le lecteur le saute et l'agent parle de lui-même. */
export const CLIP_NAMES = [
  "greeting",
  "filler.checking_calendar",
  "filler.booking",
  "filler.transferring",
  "filler.apology",
] as const;

export type ClipName = (typeof CLIP_NAMES)[number];
