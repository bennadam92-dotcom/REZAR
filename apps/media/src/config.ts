function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} manquant`);
  return value;
}

export const config = {
  port: Number(process.env["PORT"] ?? 8080),
  streamSecret: required("MEDIA_STREAM_SECRET"),
  voiceProviderId: process.env["VOICE_PROVIDER"] ?? "openai_realtime",
  openAiApiKey: process.env["OPENAI_API_KEY"] ?? "",
  openAiModel: process.env["OPENAI_REALTIME_MODEL"] ?? "gpt-realtime",
  twilio: {
    accountSid: process.env["TWILIO_ACCOUNT_SID"] ?? "",
    authToken: process.env["TWILIO_AUTH_TOKEN"] ?? "",
  },
  watchdogs: {
    /** Aucun audio de l'agent pendant ce délai → reconnexion, un seul essai. */
    agentSilenceMs: 3_000,
    /** Silence de l'appelant → relance, puis boîte vocale. */
    callerSilenceMs: 8_000,
    maxCallMs: 600_000,
    reconnectBudgetMs: 1_500,
  },
} as const;
