/**
 * Nommage des objets de stockage.
 *
 * Préfixé par l'agence puis par le commerce : purger une agence entière devient
 * une suppression par préfixe, et une clé mal formée ne peut pas pointer chez
 * un autre locataire.
 *
 * La date en tête permet les règles de cycle de vie côté fournisseur comme
 * filet de sécurité, en plus de notre propre purge.
 */
export function recordingKey(params: {
  agencyId: string;
  businessId: string;
  callId: string;
  startedAt: Date;
}): string {
  const day = params.startedAt.toISOString().slice(0, 10);
  return `recordings/${params.agencyId}/${params.businessId}/${day}/${params.callId}.wav.enc`;
}

/** Audio pré-rendu, indexé par version de configuration : publier une nouvelle
 *  version invalide naturellement le cache, sans purge explicite. */
export function agentAudioKey(params: {
  agencyId: string;
  agentConfigVersionId: string;
  clipName: string;
}): string {
  return `agent-audio/${params.agencyId}/${params.agentConfigVersionId}/${params.clipName}.ulaw`;
}

export function monthlyReportKey(params: {
  agencyId: string;
  businessId: string;
  periodStart: Date;
}): string {
  const month = params.periodStart.toISOString().slice(0, 7);
  return `reports/${params.agencyId}/${params.businessId}/${month}.pdf`;
}
