export function devWarn(...args: unknown[]) {
  if (import.meta.env.PROD) return;
  console.warn(...args);
}
