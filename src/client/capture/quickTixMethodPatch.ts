/**
 * Replaces a method and returns a function that restores it. When another
 * library has wrapped the method since, restoring would remove its wrapper
 * too, so the replacement stays in place; it must become inert by itself.
 */
export function quickTixPatchMethod<Target extends object>(
  target: Target,
  methodName: keyof Target,
  createReplacement: (original: Target[keyof Target]) => Target[keyof Target],
): () => void {
  const original = target[methodName];
  const replacement = createReplacement(original);
  target[methodName] = replacement;
  return () => {
    if (target[methodName] === replacement) target[methodName] = original;
  };
}
