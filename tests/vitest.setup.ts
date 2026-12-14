import { scrubServiceEnv } from "./serviceEnv";

scrubServiceEnv(process.env);

const BLOCKED = "Network access is blocked in tests: stub fetch explicitly.";
const blockedFetch: typeof fetch = () => Promise.reject(new Error(BLOCKED));
Object.defineProperty(globalThis, "fetch", { value: blockedFetch, writable: true, configurable: true });
