import type { Ledger } from "../../lib/sim/types";
import { rows } from "./model";

const dollars = (n: number) => Math.sign(n) * Math.round(Math.abs(n));

export function breakdown(ledger: Ledger) {
  let subtotal = 0;
  return rows.filter(([key]) => key !== "backlog" || ledger.backlog).map(([key, name]) => {
    // Round successive subtotals so the visible whole dollars still add up to profit.
    const before = dollars(subtotal);
    subtotal += ledger[key] ?? 0;
    return { key, name, amount: dollars(subtotal) - before };
  });
}
