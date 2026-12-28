import { createTixFixPrismaAdapter } from "../../src/adapters/prisma";
import { describeTixFixAdapterConformance } from "./tixFixAdapterConformance";
import { createFakePrismaClient } from "./tixFixPrismaTestClient";

describeTixFixAdapterConformance("prisma (fake client)", () =>
  Promise.resolve(
    createTixFixPrismaAdapter({ client: createFakePrismaClient() }),
  ),
);
