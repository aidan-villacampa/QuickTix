import type { QuickTixCaptureConfig } from "../quickTixClientTypes";
import type {
  QuickTixCaptureContext,
  QuickTixCaptureInstaller,
} from "./quickTixCaptureTypes";
import { quickTixInstallConsoleCapture } from "./quickTixConsoleCapture";
import { quickTixReadEnvironment } from "./quickTixEnvironment";
import { quickTixInstallErrorCapture } from "./quickTixErrorCapture";
import { quickTixInstallInteractionCapture } from "./quickTixInteractionCapture";
import { quickTixInstallNavigationCapture } from "./quickTixNavigationCapture";
import { quickTixInstallNetworkCapture } from "./quickTixNetworkCapture";

const INSTALLERS: Record<
  keyof QuickTixCaptureConfig,
  QuickTixCaptureInstaller
> = {
  environment: (context) => {
    context.record("environment", "environment", quickTixReadEnvironment());
    return () => undefined;
  },
  errors: quickTixInstallErrorCapture,
  network: quickTixInstallNetworkCapture,
  navigation: quickTixInstallNavigationCapture,
  interactions: quickTixInstallInteractionCapture,
  console: quickTixInstallConsoleCapture,
};

/** Starts every enabled source and returns a function that stops them all. */
export function quickTixInstallCapture(
  context: QuickTixCaptureContext,
  config: QuickTixCaptureConfig,
): () => void {
  const removers: (() => void)[] = [];
  for (const [source, install] of Object.entries(INSTALLERS)) {
    if (config[source as keyof QuickTixCaptureConfig] === false) continue;
    // One source failing to start must not stop the others.
    context.contain(() => {
      removers.push(install(context));
    });
  }
  return () => {
    for (const remove of removers.splice(0)) context.contain(remove);
  };
}
