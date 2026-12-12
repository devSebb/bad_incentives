import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { contestFor, type Contest, type WorldDefinition } from "../../lib/worlds/catalog";
import {
  createBoardLoader, utcDate, visibleBoard, watchUtcDate,
  type BoardLoader, type BoardSnapshot, type BoardView, type RowParser,
} from "../../lib/worlds/board";

const LOADING = Object.freeze({ status: "loading" as const });
const ERROR = Object.freeze({ status: "error" as const });
const today = () => utcDate(new Date());
const noDate = () => undefined;
const noWatch = () => () => {};

function tryContest(world: WorldDefinition, date: string): Contest | null {
  try {
    return contestFor(world, date);
  } catch {
    return null;
  }
}

/**
 * Today's UTC date, or `undefined` on the server and during hydration so the first
 * client render matches SSR. Re-resolves at UTC midnight and when the tab is shown.
 */
function useUtcToday(enabled: boolean) {
  return useSyncExternalStore(enabled ? watchUtcDate : noWatch, enabled ? today : noDate, noDate);
}

/**
 * Loads the board for `world` on `date` (frozen), or on the current UTC date when
 * `date` is omitted (floating). `world` and `parseRow` must be stable references.
 * The returned state never shows a board from another contest.
 */
export function useWorldBoard<Row>(world: WorldDefinition, { date, parseRow, cacheBust = false }: {
  date?: string;
  parseRow: RowParser<Row>;
  cacheBust?: boolean;
}): { state: BoardView<Row>; retry: () => void } {
  const floatingDate = useUtcToday(date === undefined);
  const day = date ?? floatingDate;
  const contest = useMemo(() => day === undefined ? undefined : tryContest(world, day), [world, day]);
  const [snapshot, setSnapshot] = useState<BoardSnapshot<Row>>();
  const loader = useRef<BoardLoader | null>(null);

  useEffect(() => {
    const created = createBoardLoader({ parseRow, onChange: setSnapshot });
    loader.current = created;
    return () => {
      created.dispose();
      if (loader.current === created) loader.current = null;
    };
  }, [parseRow]);

  useEffect(() => {
    if (contest) loader.current?.load(contest, { fresh: cacheBust ? Date.now() : undefined });
  }, [contest, cacheBust, parseRow]);

  const state: BoardView<Row> = contest === null ? ERROR : contest ? visibleBoard(snapshot, contest) : LOADING;
  const retry = () => {
    if (contest) loader.current?.retry({ fresh: cacheBust ? Date.now() : undefined });
  };
  return { state, retry };
}
