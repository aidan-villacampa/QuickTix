import { tixFixToJsonValue } from "../../shared/tixFixJson";
import type { TixFixCaptureInstaller } from "./tixFixCaptureTypes";
import { tixFixPatchMethod } from "./tixFixMethodPatch";

export const tixFixInstallConsoleCapture: TixFixCaptureInstaller = (
  context,
) => {
  let isActive = true;
  let isRecording = false;
  const recordCall = (level: "warn" | "error", parameters: unknown[]) => {
    // A host redact hook may itself log, which would otherwise never end.
    if (!isActive || isRecording) return;
    isRecording = true;
    context.contain(() => {
      const message = parameters.map(formatParameter).join(" ");
      context.record("console", level, { message });
    });
    isRecording = false;
  };
  const watchLevel = (level: "warn" | "error") =>
    tixFixPatchMethod(console, level, (original) => {
      return (...parameters: unknown[]) => {
        recordCall(level, parameters);
        Reflect.apply(original as () => void, console, parameters);
      };
    });
  const removers = [watchLevel("warn"), watchLevel("error")];
  return () => {
    isActive = false;
    for (const remove of removers) remove();
  };
};

function formatParameter(parameter: unknown): string {
  if (typeof parameter === "string") return parameter;
  if (parameter instanceof Error)
    return `${parameter.name}: ${parameter.message}`;
  return JSON.stringify(tixFixToJsonValue(parameter));
}
