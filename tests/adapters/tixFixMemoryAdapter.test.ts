import { createTixFixMemoryAdapter } from "../../src/adapters/memory";
import { describeTixFixAdapterConformance } from "./tixFixAdapterConformance";

describeTixFixAdapterConformance("memory", () =>
  Promise.resolve(createTixFixMemoryAdapter()),
);
