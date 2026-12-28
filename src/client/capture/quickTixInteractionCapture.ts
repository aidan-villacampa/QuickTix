import {
  QUICKTIX_IGNORE_ATTRIBUTE,
  QUICKTIX_MAX_ELEMENT_LABEL_LENGTH,
} from "../../shared/quickTixConstants";
import type { QuickTixCaptureInstaller } from "./quickTixCaptureTypes";

const CLICKABLE_SELECTOR =
  "button, a, summary, label, input, select, [role=button], [role=link], [role=tab], [role=menuitem]";
const LABELLED_SELECTOR = "button, a, summary, [role]";
const DESCRIBED_ATTRIBUTES = ["id", "name", "type", "role", "data-testid"];

const SELECTOR_BY_EVENT = {
  click: CLICKABLE_SELECTOR,
  change: "input, select, textarea",
  submit: "form",
} as const;

/** Records which element was used. Field values are never read. */
export const quickTixInstallInteractionCapture: QuickTixCaptureInstaller = (
  context,
) => {
  const onInteraction = (event: Event) => {
    context.contain(() => {
      const interaction = event.type as keyof typeof SELECTOR_BY_EVENT;
      const element = findElement(event, SELECTOR_BY_EVENT[interaction]);
      if (!element) return;
      const description = describeElement(element);
      context.record("interaction", interaction, description);
    });
  };
  // Capturing sees events even when the host app stops their propagation.
  const options = { capture: true, passive: true };
  const eventNames = Object.keys(SELECTOR_BY_EVENT);
  for (const eventName of eventNames) {
    document.addEventListener(eventName, onInteraction, options);
  }
  return () => {
    for (const eventName of eventNames) {
      document.removeEventListener(eventName, onInteraction, options);
    }
  };
};

function findElement(event: Event, selector: string): Element | null {
  const target = event.composedPath()[0];
  if (!(target instanceof Element)) return null;
  if (target.closest(`[${QUICKTIX_IGNORE_ATTRIBUTE}]`)) return null;
  return target.closest(selector);
}

function describeElement(element: Element): Record<string, string> {
  const attributes = DESCRIBED_ATTRIBUTES.map(
    (name) => [name, element.getAttribute(name)] as const,
  ).filter((entry): entry is [string, string] => Boolean(entry[1]));
  const label = readLabel(element);
  return {
    element: element.tagName.toLowerCase(),
    ...Object.fromEntries(attributes),
    ...(label && { label }),
  };
}

function readLabel(element: Element): string {
  const visibleText = element.matches(LABELLED_SELECTOR)
    ? element.textContent
    : "";
  const label = element.getAttribute("aria-label") ?? visibleText;
  return label
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, QUICKTIX_MAX_ELEMENT_LABEL_LENGTH);
}
