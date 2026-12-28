import { createQuickTixPrismaAdapter } from "../../src/adapters/prisma";
import { describeQuickTixAdapterConformance } from "./quickTixAdapterConformance";
import { createFakePrismaClient } from "./quickTixPrismaTestClient";

describeQuickTixAdapterConformance("prisma (fake client)", () =>
  Promise.resolve(
    createQuickTixPrismaAdapter({ client: createFakePrismaClient() }),
  ),
);
