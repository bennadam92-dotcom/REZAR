import { EventSchemas, Inngest } from "inngest";

type Events = {
  "call/completed": { data: { callId: string; providerCallSid: string } };
  "call/recording.ready": { data: { callId: string; storageKey: string } };
  "call/messages.queued": { data: { callId: string; agencyId: string; businessId: string } };
  "report/monthly.generate": { data: { businessId: string; periodStart: string } };
  "usage/period.rollup": { data: { businessId: string; periodStart: string } };
  "retention/purge.due": { data: { before: string } };
  "agent-config/published": { data: { agentConfigVersionId: string } };
  "billing/usage.report": { data: { agencyId: string; periodStart: string } };
};

export const inngest = new Inngest({
  id: "rezar",
  schemas: new EventSchemas().fromRecord<Events>(),
});
