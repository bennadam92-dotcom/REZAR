import { randomUUID } from "node:crypto";
import { withPlatform } from "@rezar/db";

/** Jeu d'essai minimal mais réaliste : un plombier de la Rive-Sud, ouvert du
 *  lundi au vendredi de 8 h à 17 h. */
export interface Fixture {
  agencyId: string;
  businessId: string;
  serviceId: string;
  staffId: string;
  callId: string;
  providerCallSid: string;
}

export async function seedFixture(): Promise<Fixture> {
  const suffix = randomUUID().slice(0, 8);

  return withPlatform("jeu d'essai", async (db) => {
    const agency = await db.agency.create({
      data: { slug: `agence-${suffix}`, name: "Agence Test", status: "ACTIVE" },
      select: { id: true },
    });

    const business = await db.business.create({
      data: {
        agencyId: agency.id,
        slug: `plomberie-${suffix}`,
        name: "Plomberie Tremblay",
        status: "ACTIVE",
        timezone: "America/Toronto",
        ownerPhoneE164: "+15145550100",
        averageJobValueCents: 80_000,
        emergencyJobValueCents: 200_000,
        openingHours: {
          create: [1, 2, 3, 4, 5].map((dayOfWeek) => ({
            agencyId: agency.id,
            dayOfWeek,
            opensAtMin: 8 * 60,
            closesAtMin: 17 * 60,
            isEmergencyWindow: false,
          })),
        },
        serviceAreas: {
          create: [
            {
              agencyId: agency.id,
              label: "Rive-Sud",
              postalPrefixes: ["J4B", "J4C"],
              cities: ["Longueuil", "Brossard"],
              isServed: true,
            },
          ],
        },
        agentConfig: {
          create: {
            agencyId: agency.id,
            voiceId: "test",
            allowPriceQuotes: true,
            bookingEnabled: true,
            transferEnabled: true,
            escalationKeywordsFr: ["parler à quelqu'un", "urgence"],
          },
        },
      },
      select: { id: true },
    });

    const service = await db.serviceOffering.create({
      data: {
        agencyId: agency.id,
        businessId: business.id,
        name: "Débouchage de drain",
        description: "Drain bouché, refoulement",
        priceDisclosure: "RANGE_ONLY",
        priceMinCents: 15_000,
        priceMaxCents: 30_000,
        durationMinutes: 60,
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 15,
        isEmergencyEligible: true,
      },
      select: { id: true },
    });

    const staff = await db.staffMember.create({
      data: {
        agencyId: agency.id,
        businessId: business.id,
        name: "Marc Tremblay",
        phoneE164: "+15145550100",
        isOwner: true,
        transferPriority: 10,
        isBookable: true,
      },
      select: { id: true },
    });

    const providerCallSid = `CA${suffix}${Date.now()}`;
    const call = await db.call.create({
      data: {
        agencyId: agency.id,
        businessId: business.id,
        providerCallSid,
        fromE164: "+15145559999",
        toE164: "+15145550001",
        status: "IN_PROGRESS",
        startedAt: new Date("2026-08-19T14:00:00Z"),
      },
      select: { id: true },
    });

    return {
      agencyId: agency.id,
      businessId: business.id,
      serviceId: service.id,
      staffId: staff.id,
      callId: call.id,
      providerCallSid,
    };
  });
}

export async function dropFixture(fixture: Fixture): Promise<void> {
  await withPlatform("nettoyage du jeu d'essai", async (db) => {
    await db.agency.delete({ where: { id: fixture.agencyId } });
  }).catch(() => undefined);
}
