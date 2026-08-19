import type { BusyInterval } from "@rezar/core";
import type { BusySource } from "./provider";

export interface CalendarConnectionRef {
  id: string;
  provider: "GOOGLE" | "MICROSOFT" | "CALDAV" | "INTERNAL";
  status: "ACTIVE" | "NEEDS_REAUTH" | "ERROR" | "DISCONNECTED";
  calendarId: string | null;
  externalAccountEmail: string | null;
}

/**
 * Agendas externes.
 *
 * Le contrat et la dégradation sont posés ; l'échange OAuth et les appels
 * `freeBusy` sont le module suivant. Une connexion en `NEEDS_REAUTH` est
 * volontairement traitée comme une source dégradée plutôt qu'ignorée
 * silencieusement : proposer un créneau déjà pris dans l'agenda du plombier
 * coûte plus cher que de dire « je vous confirme par texto ».
 */
export function externalBusySource(connection: CalendarConnectionRef): BusySource {
  return {
    id: `${connection.provider.toLowerCase()}:${connection.id}`,
    label: connection.externalAccountEmail ?? connection.provider,
    async fetchBusy(_range, signal): Promise<BusyInterval[]> {
      if (connection.status !== "ACTIVE") {
        throw new Error(`connexion agenda ${connection.status}`);
      }
      signal.throwIfAborted();
      // TODO(module agendas) : Google freeBusy / Microsoft Graph getSchedule,
      // avec cache 60 s rafraîchi par notification push.
      throw new Error("source d'agenda externe non implémentée");
    },
  };
}
