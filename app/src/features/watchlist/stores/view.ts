// Purpose: Persist how one Watchlist placement presents its rows; never Resource data.
import { z } from "zod";
import { persist } from "zustand/middleware";
import { createStore, type StoreApi } from "zustand/vanilla";
import { METRICS } from "../utils/tree";
import type { Watchlist } from "../api/queries";

const direction = z.enum(["asc", "desc"]);
const percentageDisplay = z.object({
  style: z.literal("percentage"),
  decimals: z.number().int().min(0).max(20),
});
const viewState = z.object({
  selectedWatchlistId: z.string().optional(),
  collapsed: z.array(z.string()).default([]),
  sort: z
    .object({ columnId: z.string(), direction })
    .nullable()
    .default(null)
    .catch(null),
  // Version 1 named a metric. Resolve it only after the selected list loads.
  legacySort: z.object({ metric: z.enum(METRICS), direction }).optional(),
  // Missing on saved version-2 views, so those keep selection, collapse, and sort.
  formulaDisplay: z.record(z.string(), percentageDisplay).default({}).catch({}),
});

/** Percentage formatting for one formula column. Default formatting stores nothing. */
export type FormulaDisplay = z.infer<typeof percentageDisplay>;
/** One placement's presentation; losing it only returns the view to its default. */
export type WatchlistView = z.infer<typeof viewState>;
/** A placement-scoped view store. */
export type WatchlistViewStore = StoreApi<WatchlistView>;

/** Resolve the old metric sort once the selected list is available. Other local preferences stay intact. @example migrateWatchlistSort(view, watchlist) */
export function migrateWatchlistSort(
  view: WatchlistViewStore,
  watchlist: Watchlist,
) {
  const { legacySort, sort } = view.getState();
  if (legacySort) {
    const column =
      watchlist.columns[
        watchlist.columns.findIndex(
          (item) =>
            item.metric.kind === legacySort.metric && item.visible !== false,
        )
      ];
    view.setState({
      legacySort: undefined,
      sort: column
        ? { columnId: column.id, direction: legacySort.direction }
        : null,
    });
  } else if (
    sort &&
    !watchlist.columns.some(
      (column) => column.id === sort.columnId && column.visible !== false,
    )
  ) {
    view.setState({ sort: null });
  }
}

/**
 * Remember one formula column's percentage display, or clear it when `display`
 * is omitted. Clearing restores that column's default formatting without
 * changing any other column, the selection, collapse, or sort. Precision
 * outside 0–20 is ignored. The placement store persists the map locally.
 * @example setFormulaDisplay(view, "wcl_7d", { style: "percentage", decimals: 2 })
 */
export function setFormulaDisplay(
  view: WatchlistViewStore,
  columnId: string,
  display?: FormulaDisplay,
) {
  const current = view.getState().formulaDisplay;
  if (!display) {
    if (!(columnId in current)) return;
    const next = { ...current };
    delete next[columnId];
    view.setState({ formulaDisplay: next });
    return;
  }
  if (
    !Number.isInteger(display.decimals) ||
    display.decimals < 0 ||
    display.decimals > 20
  )
    return;
  if (current[columnId]?.decimals === display.decimals) return;
  view.setState({
    formulaDisplay: {
      ...current,
      [columnId]: { style: "percentage", decimals: display.decimals },
    },
  });
}

/** One persisted local store per placement. Version 1 preserves selection and collapsed sections while deferring metric-to-ID resolution. Saved version 2 views keep selection, collapse, and sort; formula display defaults to empty. @example const [view] = useState(() => createWatchlistViewStore(placementId)); */
export function createWatchlistViewStore(placementId: string) {
  return createStore<WatchlistView>()(
    persist(() => viewState.parse({}), {
      name: `local:watchlist-widget:${placementId}`,
      version: 2,
      migrate: (saved) => {
        const old = z
          .object({
            selectedWatchlistId: z.string().optional(),
            collapsed: z.array(z.string()).default([]),
            sort: z
              .object({ metric: z.enum(METRICS), direction })
              .nullable()
              .optional()
              .catch(undefined),
          })
          .safeParse(saved);
        return old.success
          ? viewState.parse({
              ...old.data,
              sort: null,
              legacySort: old.data.sort ?? undefined,
            })
          : viewState.parse({});
      },
      merge: (saved, current) => {
        const parsed = viewState.safeParse(saved);
        return parsed.success ? parsed.data : current;
      },
    }),
  );
}
