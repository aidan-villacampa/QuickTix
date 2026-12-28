import type { TixFixCaptureConfig } from "../tixFixClientTypes";
import type {
  TixFixCaptureContext,
  TixFixCaptureInstaller,
} from "./tixFixCaptureTypes";
import { tixFixInstallConsoleCapture } from "./tixFixConsoleCapture";
import { tixFixReadEnvironment } from "./tixFixEnvironment";
import { tixFixInstallErrorCapture } from "./tixFixErrorCapture";
import { tixFixInstallInteractionCapture } from "./tixFixInteractionCapture";
import { tixFixInstallNavigationCapture } from "./tixFixNavigationCapture";
import { tixFixInstallNetworkCapture } from "./tixFixNetworkCapture";

const INSTALLERS: Record<keyof TixFixCaptureConfig, TixFixCaptureInstaller> = {
  environment: (context) => {
    context.record("environment", "environment", tixFixReadEnvironment());
    return () => undefined;
  },
  errors: tixFixInstallErrorCapture,
  network: tixFixInstallNetworkCapture,
  navigation: tixFixInstallNavigationCapture,
  interactions: tixFixInstallInteractionCapture,
  console: tixFixInstallConsoleCapture,
};

/** Starts every enabled source and returns a function that stops them all. */
export function tixFixInstallCapture(
  context: TixFixCaptureContext,
  config: TixFixCaptureConfig,
): () => void {
  const removers: (() => void)[] = [];
  for (const [source, install] of Object.entries(INSTALLERS)) {
    if (config[source as keyof TixFixCaptureConfig] === false) continue;
    // One source failing to start must not stop the others.
    context.contain(() => {
      removers.push(install(context));
    });
  }
  return () => {
    for (const remove of removers.splice(0)) context.contain(remove);
  };
}
