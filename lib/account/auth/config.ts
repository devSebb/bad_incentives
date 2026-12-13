import "server-only";

// The isolated CLI stack for accounts. No other destination is accepted, whatever the environment says.
const ACCOUNT_URL = "http://127.0.0.1:56421";
const LOOPBACK_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1):[1-9]\d{1,4}$/;

export type AccountConfig = {
  readonly origin: string;
  readonly host: string;
  readonly url: string;
  readonly anonKey: string;
  readonly serviceKey: string;
};

/** Fail closed. Only the four GD_ACCOUNT_ names are read, so a missing one never falls back to the shared database. */
export function accountConfig(env: NodeJS.ProcessEnv): AccountConfig | null {
  if (env.VERCEL || env.VERCEL_ENV) return null;
  const origin = env.GD_ACCOUNT_ORIGIN, anonKey = env.GD_ACCOUNT_ANON_KEY, serviceKey = env.GD_ACCOUNT_SERVICE_KEY;
  if (!origin || !LOOPBACK_ORIGIN.test(origin) || env.GD_ACCOUNT_URL !== ACCOUNT_URL) return null;
  // Equal keys would sign players in with the service role.
  if (!anonKey || !serviceKey || anonKey === serviceKey) return null;
  return { origin, host: new URL(origin).host, url: ACCOUNT_URL, anonKey, serviceKey };
}

/** Next fills in x-forwarded-host from Host when no proxy sent one, so a different value means a proxy is in front. */
export function isAccountHost({ host }: AccountConfig, headers: Headers): boolean {
  return headers.get("host") === host && (headers.get("x-forwarded-host") ?? host) === host;
}
