"use client";

import { useSyncExternalStore } from "react";
import { accountSync, CHECKING, type AccountView } from "./store";

/** Who is signed in, for anything that shows or saves a private record. Every caller shares one request. */
export function useAccount(): AccountView {
  return useSyncExternalStore(accountSync.subscribe, accountSync.getView, () => CHECKING);
}
