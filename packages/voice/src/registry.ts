import type { VoiceProvider } from "./provider";

const providers = new Map<string, VoiceProvider>();

export function registerVoiceProvider(provider: VoiceProvider): void {
  providers.set(provider.id, provider);
}

export function getVoiceProvider(id: string): VoiceProvider {
  const provider = providers.get(id);
  if (!provider) {
    throw new Error(`Fournisseur vocal inconnu : ${id} (enregistrés : ${[...providers.keys()].join(", ") || "aucun"})`);
  }
  return provider;
}

export function listVoiceProviders(): string[] {
  return [...providers.keys()];
}
