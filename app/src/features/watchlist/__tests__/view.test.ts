// Purpose: Preserve local preferences, per-column formula display, and migration from metric sorting to stable column identities.
import {
  createWatchlistViewStore,
  migrateWatchlistSort,
  setFormulaDisplay,
} from "../stores/view";
import type { Watchlist } from "../api/queries";

beforeEach(() => localStorage.clear());

test.each(["price", "priceHistory"] as const)(
  "version 1 migrates %s after the saved list loads and retains selection and collapse",
  (metric) => {
    localStorage.setItem(
      "local:watchlist-widget:test",
      JSON.stringify({
        version: 1,
        state: {
          selectedWatchlistId: "wtl_test",
          collapsed: ["wsc_closed"],
          sort: { metric, direction: "desc" },
        },
      }),
    );
    const view = createWatchlistViewStore("test");
    expect(view.getState()).toEqual({
      selectedWatchlistId: "wtl_test",
      collapsed: ["wsc_closed"],
      sort: null,
      legacySort: { metric, direction: "desc" },
      formulaDisplay: {},
    });
    migrateWatchlistSort(view, {
      columns: [{ id: "wcl_price", metric: { kind: metric }, visible: true }],
    } as unknown as Watchlist);
    expect(view.getState()).toEqual({
      selectedWatchlistId: "wtl_test",
      collapsed: ["wsc_closed"],
      sort: { columnId: "wcl_price", direction: "desc" },
      legacySort: undefined,
      formulaDisplay: {},
    });
  },
);

test("a hidden or removed sort column restores saved order without resetting other preferences", () => {
  const view = createWatchlistViewStore("test");
  view.setState({
    selectedWatchlistId: "wtl_test",
    collapsed: ["wsc_closed"],
    sort: { columnId: "wcl_formula", direction: "asc" },
  });
  migrateWatchlistSort(view, {
    columns: [{ id: "wcl_formula", visible: false }],
  } as unknown as Watchlist);
  expect(view.getState()).toMatchObject({
    selectedWatchlistId: "wtl_test",
    collapsed: ["wsc_closed"],
    sort: null,
    formulaDisplay: {},
  });
});

test("formula display rehydrates per column and a saved view keeps default formatting", () => {
  localStorage.setItem(
    "local:watchlist-widget:saved",
    JSON.stringify({
      version: 2,
      state: {
        selectedWatchlistId: "wtl_saved",
        collapsed: ["wsc_open"],
        sort: { columnId: "wcl_change", direction: "asc" },
      },
    }),
  );
  const saved = createWatchlistViewStore("saved");
  expect(saved.getState()).toMatchObject({
    selectedWatchlistId: "wtl_saved",
    collapsed: ["wsc_open"],
    sort: { columnId: "wcl_change", direction: "asc" },
    formulaDisplay: {},
  });

  const view = createWatchlistViewStore("columns");
  view.setState({
    selectedWatchlistId: "wtl_test",
    collapsed: ["wsc_closed"],
    sort: { columnId: "wcl_price", direction: "desc" },
  });
  setFormulaDisplay(view, "wcl_7d", { style: "percentage", decimals: 2 });
  setFormulaDisplay(view, "wcl_30d", { style: "percentage", decimals: 1 });
  const again = createWatchlistViewStore("columns");
  expect(again.getState()).toMatchObject({
    selectedWatchlistId: "wtl_test",
    collapsed: ["wsc_closed"],
    sort: { columnId: "wcl_price", direction: "desc" },
  });
  expect(again.getState().formulaDisplay).toEqual({
    wcl_7d: { style: "percentage", decimals: 2 },
    wcl_30d: { style: "percentage", decimals: 1 },
  });
  setFormulaDisplay(again, "wcl_7d");
  const cleared = createWatchlistViewStore("columns");
  expect(cleared.getState().formulaDisplay).toEqual({
    wcl_30d: { style: "percentage", decimals: 1 },
  });
});
