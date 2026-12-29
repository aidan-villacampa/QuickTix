import { MongoClient, type Db } from "mongodb";
import { afterAll, describe, expect, it, vi } from "vitest";

import {
  createQuickTixMongodbAdapter,
  quickTixCreateMongodbIndexes,
} from "../../src/adapters/mongodb";
import {
  buildTestHistoryEntry,
  buildTestLogEvent,
  buildTestTicket,
  buildTestUpdate,
  describeQuickTixAdapterConformance,
} from "./quickTixAdapterConformance";
import { createFakeMongodbDatabase } from "./quickTixMongodbTestDatabase";

const DUPLICATE_KEY = 11_000;

function createStubDatabase(methods: Record<string, unknown>) {
  return { collection: () => methods } as unknown as Db;
}

describeQuickTixAdapterConformance("mongodb (fake database)", () => {
  const { database } = createFakeMongodbDatabase();
  return Promise.resolve(createQuickTixMongodbAdapter({ database }));
});

describe("mongodb records that could not be moved", () => {
  it("stay readable and are moved by the next write", async () => {
    const { database, listDocuments } = createFakeMongodbDatabase();
    const adapter = createQuickTixMongodbAdapter({ database });
    await adapter.quickTixInsertTicket(buildTestTicket());
    const history = listDocuments("quicktix_ticket_history");
    const push = vi.spyOn(history, "push").mockImplementationOnce(() => {
      throw new Error("connection lost");
    });
    const write = (historyId: string, title: string) =>
      adapter.quickTixUpdateTicket(
        buildTestUpdate({
          changes: { title },
          historyEntries: [buildTestHistoryEntry({ historyId })],
        }),
      );
    const listIds = async () => {
      const entries =
        await adapter.quickTixListTicketHistoryEntries("ticket-1");
      return entries.map((entry) => entry.historyId);
    };

    expect(await write("history-1", "first")).toBe("written");
    expect(push).toHaveBeenCalledOnce();
    expect(history).toHaveLength(0);
    expect(await listIds()).toEqual(["history-1"]);

    expect(await write("history-2", "second")).toBe("written");
    expect(history).toHaveLength(2);
    expect(await listIds()).toEqual(["history-1", "history-2"]);
    const [ticket] = listDocuments("quicktix_tickets");
    expect(ticket?.["pendingRecords"]).toEqual([]);
  });
});

describe("mongodb adapter operations", () => {
  it("ignores repeated events but not other write failures", async () => {
    const insertMany = vi.fn();
    const adapter = createQuickTixMongodbAdapter({
      database: createStubDatabase({ insertMany }),
    });
    const failWith = (...codes: number[]) =>
      Object.assign(new Error("bulk write"), {
        code: DUPLICATE_KEY,
        writeErrors: codes.map((code) => ({ code })),
      });
    insertMany.mockRejectedValueOnce(failWith(DUPLICATE_KEY));
    await adapter.quickTixInsertLogEvents([buildTestLogEvent()]);
    insertMany.mockRejectedValueOnce(failWith(DUPLICATE_KEY, 121));
    await expect(
      adapter.quickTixInsertLogEvents([buildTestLogEvent()]),
    ).rejects.toThrow("bulk write");
    await adapter.quickTixInsertLogEvents([]);
    expect(insertMany).toHaveBeenCalledTimes(2);
  });

  it("maps duplicate fingerprints to a conflict", async () => {
    const insertOne = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("duplicate"), { code: DUPLICATE_KEY }),
      );
    const adapter = createQuickTixMongodbAdapter({
      database: createStubDatabase({ insertOne }),
    });
    expect(await adapter.quickTixInsertTicket(buildTestTicket())).toBe(
      "conflict",
    );
  });

  it("stores timestamps as native dates", async () => {
    const insertOne = vi.fn().mockResolvedValue({});
    const adapter = createQuickTixMongodbAdapter({
      database: createStubDatabase({ insertOne }),
    });
    const ticket = buildTestTicket();
    await adapter.quickTixInsertTicket(ticket);
    expect(insertOne).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: ticket.ticketId,
        createdAt: new Date(ticket.createdAt),
      }),
    );
  });
});

const mongodbUrl = process.env["QUICKTIX_TEST_MONGODB_URL"];

describe.skipIf(!mongodbUrl)("live MongoDB", () => {
  const client = new MongoClient(mongodbUrl ?? "mongodb://unused.invalid");
  afterAll(() => client.close());
  describeQuickTixAdapterConformance("mongodb", async () => {
    const database = client.db("quicktix_conformance");
    await quickTixCreateMongodbIndexes(database);
    const collections = await database.listCollections().toArray();
    for (const { name } of collections) {
      await database.collection(name).deleteMany({});
    }
    return createQuickTixMongodbAdapter({ database });
  });
});
