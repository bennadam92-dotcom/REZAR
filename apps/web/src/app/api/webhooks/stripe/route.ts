import Stripe from "stripe";
import { withPlatform } from "@rezar/db";
import { markWebhookProcessed, recordWebhookEvent } from "@/lib/webhooks/idempotency";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ROUTE CRITIQUE 4 — facturation.
 *
 * Trois règles :
 *
 * 1. La signature est vérifiée sur le corps BRUT. Next.js ne doit pas parser
 *    le JSON avant : un corps re-sérialisé ne correspond plus à la signature.
 * 2. `event.id` est la clé d'idempotence. Stripe rejoue jusqu'à trois jours ;
 *    un abonnement ne doit pas être appliqué deux fois.
 * 3. Aucune donnée de carte n'atteint ce code, ni aucun autre. On ne reçoit
 *    que des identifiants Stripe et des états.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env["STRIPE_WEBHOOK_SECRET"];
  const apiKey = process.env["STRIPE_SECRET_KEY"];
  if (!secret || !apiKey) return new Response("stripe non configuré", { status: 500 });

  const raw = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response("signature absente", { status: 400 });

  const stripe = new Stripe(apiKey);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(raw, signature, secret);
  } catch {
    await recordWebhookEvent({
      provider: "stripe",
      providerEventId: `invalid:${signature.slice(0, 64)}`,
      eventType: "signature.invalid",
      signatureVerified: false,
      payload: { length: raw.length },
    }).catch(() => undefined);
    return new Response("signature invalide", { status: 403 });
  }

  const recorded = await recordWebhookEvent({
    provider: "stripe",
    providerEventId: event.id,
    eventType: event.type,
    signatureVerified: true,
    payload: event as unknown,
  });
  if (!recorded.isNew) return new Response(null, { status: 204 });

  try {
    await handleStripeEvent(event);
    await markWebhookProcessed(recorded.id);
    return new Response(null, { status: 204 });
  } catch (error) {
    await markWebhookProcessed(recorded.id, error instanceof Error ? error.message : String(error));
    return new Response("échec du traitement", { status: 500 });
  }
}

async function handleStripeEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(event.data.object);
      return;

    case "invoice.paid":
    case "invoice.payment_failed":
      await mirrorInvoice(event.data.object);
      return;

    default:
      // Les autres types sont enregistrés mais non traités : la table
      // webhook_events sert de journal complet pour l'audit de facturation.
      return;
  }
}

async function syncSubscription(subscription: Stripe.Subscription): Promise<void> {
  await withPlatform("synchronisation d'abonnement Stripe", async (db) => {
    const existing = await db.subscription.findUnique({
      where: { stripeSubscriptionId: subscription.id },
      select: { id: true, agencyId: true },
    });
    if (!existing) return;

    const status = mapSubscriptionStatus(subscription.status);
    await db.subscription.update({
      where: { id: existing.id },
      data: {
        status,
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
        canceledAt: subscription.canceled_at ? new Date(subscription.canceled_at * 1_000) : null,
      },
    });

    // Un défaut de paiement suspend l'agence, ce qui fait basculer tous ses
    // commerces sur le renvoi direct au propriétaire — jamais sur le silence.
    await db.agency.update({
      where: { id: existing.agencyId },
      data: {
        status: status === "PAST_DUE" ? "PAST_DUE" : status === "CANCELED" ? "CANCELLED" : "ACTIVE",
      },
    });
  });
}

async function mirrorInvoice(invoice: Stripe.Invoice): Promise<void> {
  await withPlatform("miroir de facture Stripe", async (db) => {
    const customerId = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
    if (!customerId || !invoice.id) return;

    const agency = await db.agency.findUnique({
      where: { stripeCustomerId: customerId },
      select: { id: true },
    });
    if (!agency) return;

    const data = {
      agencyId: agency.id,
      stripeInvoiceId: invoice.id,
      number: invoice.number ?? null,
      status: invoice.status ?? "unknown",
      currency: invoice.currency.toUpperCase(),
      subtotalCents: invoice.subtotal ?? 0,
      taxCents: invoice.total_taxes?.reduce((sum, t) => sum + t.amount, 0) ?? 0,
      totalCents: invoice.total ?? 0,
      amountPaidCents: invoice.amount_paid ?? 0,
      hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
      pdfUrl: invoice.invoice_pdf ?? null,
      issuedAt: invoice.created ? new Date(invoice.created * 1_000) : null,
      paidAt: invoice.status === "paid" ? new Date() : null,
    };

    await db.invoice.upsert({
      where: { stripeInvoiceId: invoice.id },
      create: data,
      update: data,
    });
  });
}

function mapSubscriptionStatus(
  status: Stripe.Subscription.Status,
): "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED" | "INCOMPLETE" | "UNPAID" {
  switch (status) {
    case "trialing":
      return "TRIALING";
    case "active":
      return "ACTIVE";
    case "past_due":
      return "PAST_DUE";
    case "canceled":
      return "CANCELED";
    case "unpaid":
      return "UNPAID";
    default:
      return "INCOMPLETE";
  }
}
