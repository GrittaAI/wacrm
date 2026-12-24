"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Lock, Plus, Trash2, Undo2 } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createDataClient } from "@/lib/data/client";
import {
  STAGE_COLORS,
  addStage,
  canMove,
  cleanStageName,
  defaultTargetFor,
  hasDefaultName,
  isLockedStage,
  moveStage,
  moveTargets,
  nextColor,
  orderStages,
  renumber,
  stageKeyOf,
  MAX_STAGE_NAME,
  type EditableStage,
} from "@/lib/coaching/enquiry-stages";
import { cn } from "@/lib/utils";

interface Row extends EditableStage {
  /** What the coach sees and edits. */
  label: string;
  isNew?: boolean;
}

interface EnquiryStagesSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipelineId: string;
  stages: readonly EditableStage[];
  /** stage id → how many enquiries sit in it */
  counts: ReadonlyMap<string, number>;
  onSaved: () => void;
}

/** Add, rename, recolour, reorder and delete the Enquiries board's columns. */
export function EnquiryStagesSheet({ open, onOpenChange, pipelineId, stages, counts, onSaved }: EnquiryStagesSheetProps) {
  const t = useTranslations("Coaching.enquiries.stagesSheet");
  const tStages = useTranslations("Coaching.enquiries.stages");
  const tc = useTranslations("Coaching.common");

  const toRows = useMemo(
    () => () =>
      renumber(stages).map((s): Row => {
        const key = stageKeyOf(s);
        return { ...s, label: key && hasDefaultName(s) ? tStages(key) : s.name };
      }),
    [stages, tStages],
  );
  const [rows, setRows] = useState<Row[]>(toRows);
  /** deleted stage id → where its enquiries go */
  const [deleted, setDeleted] = useState<Map<string, string>>(new Map());
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRows(toRows());
    setDeleted(new Map());
    setDraft("");
  }, [open, toRows]);

  const live = rows.filter((r) => !deleted.has(r.id));
  const names = live.map((r) => cleanStageName(r.label).toLowerCase());
  const emptyName = names.some((n) => n === "");
  const duplicate = new Set(names).size !== names.length;
  const draftName = cleanStageName(draft);
  const draftClash = draftName !== "" && names.includes(draftName.toLowerCase());

  function patch(id: string, change: Partial<Row>) {
    setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...change } : r)));
  }

  function remove(row: Row) {
    if (row.isNew) {
      const remaining = live.filter((r) => r.id !== row.id);
      setRows((cur) => renumber(cur.filter((r) => r.id !== row.id)));
      // Cards that were headed for this new stage go back to their default.
      setDeleted((cur) => {
        const next = new Map(cur);
        for (const [id, to] of next) {
          if (to === row.id) next.set(id, defaultTargetFor(remaining.concat(rows.filter((r) => r.id === id)), id) ?? to);
        }
        return next;
      });
      return;
    }
    const target = defaultTargetFor(live, row.id);
    if (!target) return;
    setDeleted((cur) => {
      const next = new Map(cur);
      // Cards headed for this stage follow its own cards.
      for (const [id, to] of next) if (to === row.id) next.set(id, target);
      return next.set(row.id, target);
    });
  }

  function add() {
    if (!draftName || draftClash) return;
    setRows((cur) =>
      addStage(cur, {
        id: crypto.randomUUID(),
        name: draftName,
        label: draftName,
        color: nextColor(cur),
        position: 0,
        stage_key: null,
        isNew: true,
      }),
    );
    setDraft("");
  }

  async function save() {
    if (emptyName || duplicate) return;
    setSaving(true);
    const db = createDataClient();
    try {
      const kept = renumber(live);
      const toRow = (r: Row) => {
        const key = stageKeyOf(r);
        const label = cleanStageName(r.label);
        // A built-in stage left as it was keeps its stored name, so it
        // goes on showing in each coach's language.
        const name = key && label === tStages(key) && hasDefaultName(r) ? r.name : label;
        return { id: r.id, pipeline_id: pipelineId, name, color: r.color, position: r.position, stage_key: r.stage_key };
      };
      // 1. New stages first, so cards can move into them.
      const added = kept.filter((r) => r.isNew).map(toRow);
      if (added.length) {
        const ins = await db.from("pipeline_stages").insert(added);
        if (ins.error) throw ins.error;
      }
      // 2. Move the enquiries out of each deleted stage, then delete it.
      for (const [id, target] of deleted) {
        // Every allowed target is an open stage, so a card keeps its status.
        const moved = await db
          .from("deals")
          .update({ stage_id: target })
          .eq("pipeline_id", pipelineId)
          .eq("stage_id", id);
        if (moved.error) throw moved.error;
        const gone = await db.from("pipeline_stages").delete().eq("id", id).eq("pipeline_id", pipelineId);
        if (gone.error) throw gone.error;
      }
      // 3. Names, colours and order of the stages that stay.
      const existing = kept.filter((r) => !r.isNew).map(toRow);
      if (existing.length) {
        const up = await db.from("pipeline_stages").upsert(existing, { onConflict: "id" });
        if (up.error) throw up.error;
      }
      toast.success(t("saved"));
      onSaved();
      onOpenChange(false);
    } catch {
      toast.error(t("failed"));
      onSaved();
      // Part of the save may have gone through; reopening starts from what did.
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  const ordered = orderStages(rows);

  return (
    <Sheet open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto p-4">
          <ol className="space-y-2" aria-label={t("title")}>
            {ordered.map((row) => {
              const locked = isLockedStage(row);
              const gone = deleted.get(row.id);
              const count = counts.get(row.id) ?? 0;
              const name = cleanStageName(row.label) || t("unnamed");
              if (gone) {
                return (
                  <li key={row.id} className="rounded-lg border border-dashed border-red-500/40 bg-red-500/5 p-3">
                    <div className="flex items-center gap-2">
                      <span aria-hidden className="size-3 shrink-0 rounded-full opacity-50" style={{ backgroundColor: row.color }} />
                      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground line-through">{name}</span>
                      <Button variant="ghost" size="sm" onClick={() => setDeleted((cur) => { const n = new Map(cur); n.delete(row.id); return n; })}>
                        <Undo2 />
                        {t("undo")}
                      </Button>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{t("willDelete")}</p>
                    {stageKeyOf(row) === "replied" && (
                      <p className="mt-1 text-xs text-amber-700 night:text-amber-300">{t("repliedWarning")}</p>
                    )}
                    {count > 0 && (
                      <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-foreground">
                        {t("moveCardsTo", { count })}
                        <select
                          value={gone}
                          onChange={(e) => setDeleted((cur) => new Map(cur).set(row.id, e.target.value))}
                          className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
                        >
                          {moveTargets(live, row.id).map((s) => (
                            <option key={s.id} value={s.id}>
                              {cleanStageName(s.label)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </li>
                );
              }
              return (
                <li key={row.id} className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 p-2 max-md:flex-wrap max-md:gap-1">
                  <ColorPicker
                    value={row.color}
                    label={t("changeColor", { name })}
                    onChange={(color) => patch(row.id, { color })}
                  />
                  <Input
                    value={row.label}
                    maxLength={MAX_STAGE_NAME}
                    aria-label={t("nameOf", { name })}
                    aria-invalid={cleanStageName(row.label) === "" || undefined}
                    onChange={(e) => patch(row.id, { label: e.target.value })}
                    className="h-8 min-w-0 flex-1 bg-background text-sm max-md:basis-[calc(100%-3rem)]"
                  />
                  {/* Phones: the name gets the first line, count and buttons sit under it on the right. */}
                  <div className="contents max-md:ml-auto max-md:flex max-md:items-center max-md:gap-1">
                  {count > 0 && (
                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground" title={t("countTitle", { count })}>
                      {count}
                    </span>
                  )}
                  {/* Every stage moves (the board's logic goes by stage key, not
                      place); New, Won and Lost can't be deleted, so they show a lock. */}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={!canMove(live, row.id, -1)}
                    aria-label={t("moveLeft", { name })}
                    onClick={() => setRows((cur) => moveStage(cur.filter((r) => !deleted.has(r.id)), row.id, -1).concat(cur.filter((r) => deleted.has(r.id))))}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={!canMove(live, row.id, 1)}
                    aria-label={t("moveRight", { name })}
                    onClick={() => setRows((cur) => moveStage(cur.filter((r) => !deleted.has(r.id)), row.id, 1).concat(cur.filter((r) => deleted.has(r.id))))}
                  >
                    <ChevronRight />
                  </Button>
                  {locked ? (
                    <span role="img" className="inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground" title={t("lockedHint")} aria-label={t("lockedHint")}>
                      <Lock className="size-3.5" />
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("delete", { name })}
                      className="text-muted-foreground hover:text-red-500"
                      onClick={() => remove(row)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                  </div>
                </li>
              );
            })}
          </ol>

          <form
            className="mt-4 flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <Input
              value={draft}
              maxLength={MAX_STAGE_NAME}
              placeholder={t("addPlaceholder")}
              aria-label={t("addLabel")}
              onChange={(e) => setDraft(e.target.value)}
              className="h-9 flex-1"
            />
            <Button type="submit" variant="outline" disabled={!draftName || draftClash}>
              <Plus />
              {t("add")}
            </Button>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">{t("lockedNote")}</p>
          {(emptyName || duplicate || draftClash) && (
            <p role="alert" className="mt-2 text-xs text-red-600 night:text-red-400">
              {emptyName ? t("emptyName") : t("duplicate")}
            </p>
          )}
        </div>

        <SheetFooter className="flex-row justify-end border-t border-border">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {tc("cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={saving || emptyName || duplicate}>
            {saving ? tc("saving") : t("save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function ColorPicker({ value, label, onChange }: { value: string; label: string; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex size-8 items-center justify-center rounded-md hover:bg-muted max-md:size-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="size-3.5 rounded-full ring-1 ring-border" style={{ backgroundColor: value }} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div role="listbox" aria-label={label} className="absolute left-0 top-9 z-20 max-md:top-12 grid w-36 grid-cols-4 gap-1.5 rounded-lg max-md:w-max max-md:gap-2 border border-border bg-popover p-2 shadow-lg">
            {STAGE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="option"
                aria-selected={c === value}
                aria-label={c}
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                }}
                className={cn("size-6 rounded-full border-2 transition-transform hover:scale-110 max-md:size-11", c === value ? "border-foreground" : "border-transparent")}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
