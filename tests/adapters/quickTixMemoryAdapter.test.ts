import { createQuickTixMemoryAdapter } from "../../src/adapters/memory";
import { describeQuickTixAdapterConformance } from "./quickTixAdapterConformance";

describeQuickTixAdapterConformance("memory", () =>
  Promise.resolve(createQuickTixMemoryAdapter()),
);
