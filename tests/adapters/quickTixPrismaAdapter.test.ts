import { expect, it, vi } from "vitest";

import { createQuickTixPrismaAdapter } from "../../src/adapters/prisma";
import {
  buildTestTicket,
  describeQuickTixAdapterConformance,
} from "./quickTixAdapterConformance";
import { createFakePrismaClient } from "./quickTixPrismaTestClient";

describeQuickTixAdapterConformance("prisma (fake client)", () =>
  Promise.resolve(
    createQuickTixPrismaAdapter({ client: createFakePrismaClient() }),
  ),
);

it("repeats a transaction that the database cancelled", async () => {
  const client = createFakePrismaClient();
  const adapter = createQuickTixPrismaAdapter({ client });
  await adapter.quickTixInsertTicket(
    buildTestTicket({ fingerprint: "same", openFingerprint: "same" }),
  );
  vi.spyOn(client, "$transaction").mockRejectedValueOnce(
    Object.assign(new Error("deadlock"), { code: "P2034" }),
  );
  const ticket = await adapter.quickTixRecordTicketOccurrence({
    openFingerprint: "same",
    affectedUserId: null,
    occurredAt: "2026-01-01T11:00:00.000Z",
  });
  expect(ticket?.occurrenceCount).toBe(2);
});
