export interface OutboundMessage {
  channel: "SMS" | "EMAIL";
  toAddress: string;
  fromAddress: string;
  fromName?: string | null;
  replyTo?: string | null;
  subject?: string | null;
  body: string;
}

export interface SendResult {
  providerMessageId: string | null;
  /** Erreur permanente : ne pas réessayer (numéro invalide, adresse morte). */
  permanentFailure?: boolean;
}

export interface MessageTransport {
  readonly id: string;
  readonly channel: "SMS" | "EMAIL";
  send(message: OutboundMessage): Promise<SendResult>;
}
