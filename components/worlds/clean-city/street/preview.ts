/** Environment the `/dev/clean-city` guard reads. `process.env` satisfies it. */
export type PreviewEnv = Readonly<Record<string, string | undefined>>;

/**
 * The street test is a local-only preview. It opens only when a local build or
 * dev server opts in with `CITY_STREET_PREVIEW=1`, and never on Vercel: any
 * `VERCEL` or `VERCEL_ENV` value, even an empty one, keeps it closed.
 */
export function streetPreviewAllowed(env: PreviewEnv): boolean {
  return env.CITY_STREET_PREVIEW === "1" && env.VERCEL === undefined && env.VERCEL_ENV === undefined;
}
