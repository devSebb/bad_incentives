"use client";

import { useMemo, useSyncExternalStore } from "react";
import { accountSync, type AccountView } from "../../components/account/sync/store";
import { useAccount } from "../../components/account/sync/useAccount";
import { EMPTY, FACTORY, robotKey, type Look, type Snapshot, type WorldId } from "./model";
import { getSnapshot, serverSnapshot, subscribe } from "./store";

/** `account.status` says whose record this is. The two are never merged, and never stand in for each other. */
export type GarageView = Snapshot & { account: AccountView };

function garageOf(browser: Snapshot, account: AccountView): GarageView {
  switch (account.status) {
    case "checking": return { status: "loading", progress: EMPTY, account };
    case "browser": return { ...browser, account };
    case "account": return { status: account.progress ? "ready" : "blocked", progress: account.progress ?? EMPTY, account };
  }
}

export function useGarage(): GarageView {
  const browser = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
  const account = useAccount();
  return useMemo(() => garageOf(browser, account), [browser, account]);
}

function subscribeLooks(notify: () => void) {
  const stopBrowser = subscribe(notify), stopAccount = accountSync.subscribe(notify);
  return () => {
    stopBrowser();
    stopAccount();
  };
}

/** The browser's looks stay on while we ask, so a guest's fleet never flashes back to factory. */
function lookNow(key: string): Look {
  const account = accountSync.getView();
  const { looks } = account.status === "account" ? account.progress ?? EMPTY : getSnapshot().progress;
  return looks[key] ?? FACTORY;
}

export function useLook(world: WorldId, name: string): Look {
  const key = robotKey(world, name);
  return useSyncExternalStore(subscribeLooks, () => lookNow(key), () => FACTORY);
}
