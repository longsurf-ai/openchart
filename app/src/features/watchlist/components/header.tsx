// Purpose: Own the Watchlist's switcher, naming, and add/column actions inside its content, not the card chrome.
import {
  ChevronDown,
  Columns3,
  FolderPlus,
  Pencil,
  Plus,
  Trash2,
  Settings2,
} from "lucide-react";
import { useContext, useRef, useState, type ReactNode } from "react";
import { useStore } from "zustand";

import { Badge } from "@openchart/app/components/ui/badge";
import { Button } from "@openchart/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@openchart/app/components/ui/dropdown";
import { Input } from "@openchart/app/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@openchart/app/components/ui/tooltip";
import { useWidget } from "@openchart/app/hooks/use-widget";

import type { Watchlist } from "../api/queries";
import { setFormulaDisplay } from "../stores/view";
import { COLUMNS, columnTitle } from "../utils/columns";
import { METRICS, toggleColumn, toggleColumnVisibility } from "../utils/tree";
import { useWatchlistPlacement, WatchlistPromptEditor } from "./context";
import { SemanticColumnDialog } from "./semantic-column-dialog";
import { WatchlistMenuItems } from "./watchlist-menu";

function Action({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Per-column Default or Percentage display. Percentage starts at two decimals. */
function FormulaDisplayMenu({
  columnId,
  title,
}: {
  columnId: string;
  title: string;
}) {
  const { view } = useWatchlistPlacement();
  const display = useStore(view, (state) => state.formulaDisplay[columnId]);
  const choose = (value: string) => {
    if (value === "percentage")
      setFormulaDisplay(view, columnId, {
        style: "percentage",
        decimals: display?.decimals ?? 2,
      });
    else setFormulaDisplay(view, columnId);
  };
  // An unsaved entry, such as a cleared field. Leaving the field restores the saved precision.
  const [draft, setDraft] = useState<string>();
  const decimalsInput = useRef<HTMLInputElement>(null);
  const decimalsId = `formula-decimals-${columnId}`;
  return (
    <DropdownMenuSub onOpenChange={() => setDraft(undefined)}>
      <DropdownMenuSubTrigger
        aria-label={`Display for ${title}`}
        className="shrink-0 px-2"
      >
        Display
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-44">
        <DropdownMenuRadioGroup
          value={display ? "percentage" : "default"}
          onValueChange={choose}
        >
          <DropdownMenuRadioItem
            value="default"
            onSelect={(event) => {
              event.preventDefault();
              choose("default");
            }}
          >
            Default
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="percentage"
            onKeyDown={(event) => {
              if (display && event.key === "ArrowDown") {
                event.preventDefault();
                decimalsInput.current?.focus();
              }
            }}
            onSelect={(event) => {
              event.preventDefault();
              choose("percentage");
            }}
          >
            Percentage
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <label className="text-sm" htmlFor={decimalsId}>
            Decimals
          </label>
          <Input
            ref={decimalsInput}
            id={decimalsId}
            aria-label={`Decimals for ${title}`}
            className="h-8 w-16 tabular-nums"
            type="number"
            inputMode="numeric"
            min={0}
            max={20}
            step={1}
            disabled={!display}
            value={draft ?? display?.decimals ?? 2}
            onBlur={() => setDraft(undefined)}
            onKeyDown={(event) => {
              if (event.key !== "Escape" && event.key !== "Tab")
                event.stopPropagation();
            }}
            onChange={(event) => {
              if (!display) return;
              const entry = event.currentTarget.value;
              setDraft(entry);
              const decimals = Number(entry);
              if (entry === "" || !Number.isInteger(decimals)) return;
              setFormulaDisplay(view, columnId, {
                style: "percentage",
                decimals,
              });
            }}
          />
        </div>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** The Watchlist menu and actions; a deleted Watchlist keeps only switching and creation. @example <WatchlistHeader watchlist={watchlist} /> */
export function WatchlistHeader({
  watchlist,
}: {
  watchlist: Watchlist | null;
}) {
  const [research, setResearch] = useState(false);
  const researchEnabled = useContext(WatchlistPromptEditor) !== null;
  const { transport } = useWidget();
  const {
    save,
    watchlistId,
    addSymbol,
    openDialog,
    switchTo,
    addFormula,
    configureFormula,
  } = useWatchlistPlacement();
  return (
    <>
      <div className="flex h-9 shrink-0 items-center gap-1 px-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="min-w-0 gap-1 px-1.5 font-semibold"
            >
              <span
                className={
                  watchlist ? "truncate" : "truncate text-muted-foreground"
                }
              >
                {watchlist?.name ?? "Watchlists"}
              </span>
              <ChevronDown aria-hidden className="size-3.5 shrink-0" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {watchlist ? (
              <DropdownMenuItem
                onSelect={() =>
                  openDialog({ kind: "watchlist", name: watchlist.name })
                }
              >
                <Pencil /> Rename
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              onSelect={() => openDialog({ kind: "new-watchlist" })}
            >
              <Plus /> New watchlist
            </DropdownMenuItem>
            {watchlist ? (
              <DropdownMenuItem
                onSelect={() =>
                  openDialog({ kind: "delete-watchlist", name: watchlist.name })
                }
              >
                <Trash2 /> Delete watchlist
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Watchlists</DropdownMenuLabel>
            <WatchlistMenuItems
              transport={transport}
              selectedId={watchlistId}
              onPick={switchTo}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        {watchlist ? (
          <div className="ml-auto flex shrink-0 items-center">
            <Action label="Add symbol" onClick={() => addSymbol()}>
              <Plus className="size-4" />
            </Action>
            <Action
              label="New section"
              onClick={() => openDialog({ kind: "new-section" })}
            >
              <FolderPlus className="size-4" />
            </Action>
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Columns">
                      <Columns3 className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>Columns</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                {METRICS.map((metric) => (
                  <DropdownMenuCheckboxItem
                    key={metric}
                    checked={watchlist.columns.some(
                      (column) =>
                        column.metric.kind === metric &&
                        column.visible !== false,
                    )}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={() =>
                      save.mutate((current) => toggleColumn(current, metric))
                    }
                  >
                    {COLUMNS[metric].title}
                  </DropdownMenuCheckboxItem>
                ))}
                {watchlist.columns
                  .filter<Watchlist["columns"][number]>(
                    (column): column is Watchlist["columns"][number] =>
                      column.metric.kind === "formula",
                  )
                  .map<ReactNode>((column) => (
                    <div key={column.id} className="flex items-center gap-1">
                      <DropdownMenuCheckboxItem
                        className="min-w-0 flex-1 gap-2"
                        checked={column.visible !== false}
                        onSelect={(event) => event.preventDefault()}
                        onCheckedChange={() =>
                          save.mutate((current) =>
                            toggleColumnVisibility(current, column.id),
                          )
                        }
                      >
                        <span className="max-w-40 truncate">
                          {columnTitle(column)}
                        </span>
                        <Badge
                          variant="outline"
                          className="rounded-full px-1.5 py-0 text-2xs font-normal text-muted-foreground"
                        >
                          Formula
                        </Badge>
                      </DropdownMenuCheckboxItem>
                      <FormulaDisplayMenu
                        columnId={column.id}
                        title={columnTitle(column)}
                      />
                      <DropdownMenuItem
                        aria-label={`Settings for ${columnTitle(column)}`}
                        className="shrink-0 px-2"
                        onSelect={() => configureFormula(column.id)}
                      >
                        <Settings2 className="size-3.5" />
                      </DropdownMenuItem>
                    </div>
                  ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={addFormula}>
                  <Plus /> Add formula column…
                </DropdownMenuItem>
                {researchEnabled ? (
                  <DropdownMenuItem onSelect={() => setResearch(true)}>
                    <Plus /> Add AI research column
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null}
      </div>
      {research ? (
        <SemanticColumnDialog onClose={() => setResearch(false)} />
      ) : null}
    </>
  );
}
