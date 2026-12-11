const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

export function getPlayerId(): string | undefined {
  try {
    const key = "gd.player";
    const saved = window.localStorage.getItem(key);
    if (saved && uuid.test(saved)) return saved;
    const id = window.crypto.randomUUID();
    window.localStorage.setItem(key, id);
    return id;
  } catch {
    // No stable identity if the browser denies storage or secure random UUIDs.
    return undefined;
  }
}

export type Filing = { rank?: number; profit?: number; percentile?: number; firstAttempt?: boolean; error?: string };

export function filingLine({ rank, percentile, firstAttempt }: Filing) {
  return ["Filed", rank != null && `#${rank}`, percentile != null && `beat ${percentile}% of managers`, firstAttempt && "first attempt"]
    .filter(Boolean).join(" · ");
}
