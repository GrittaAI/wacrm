"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { GripVertical, Plus, X } from "lucide-react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { DialogKeyboardSensor } from "@/lib/dnd/dialog-keyboard-sensor";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { CURRENCIES } from "@/lib/currency";
import { cn } from "@/lib/utils";
import type { Pipeline } from "@/types";
import {
  ADDED_STAGE_COLORS,
  BOARD_TEMPLATES,
  boardTemplate,
  stageListProblem,
  stageRows,
  type BoardTemplateId,
} from "@/lib/pipelines/board-templates";

interface DraftStage {
  /** Local key for the list and drag-and-drop; not saved. */
  key: string;
  name: string;
  color: string;
}

interface AddBoardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The board was made: open its tab. */
  onCreated: (pipeline: Pipeline) => void;
}

let nextKey = 0;
const newKey = () => `stage-${++nextKey}`;

/**
 * "Add board": a name, a starting template (Sales, Renewals, Blank) and
 * the stage list, which can be renamed, removed, added to and reordered
 * by dragging. Creating inserts the board and its stages the way the
 * old Pipelines screen did.
 */
export function AddBoardDialog({ open, onOpenChange, onCreated }: AddBoardDialogProps) {
  const t = useTranslations("Boards.addDialog");
  const tPage = useTranslations("Pipelines.page");
  const { user, accountId, defaultCurrency } = useAuth();

  const templateStages = (id: BoardTemplateId): DraftStage[] =>
    boardTemplate(id).stages.map((s) => ({ key: newKey(), name: t(`stageNames.${s.nameKey}`), color: s.color }));

  const [name, setName] = useState("");
  const [template, setTemplate] = useState<BoardTemplateId>("sales");
  const [stages, setStages] = useState<DraftStage[]>(() => templateStages("sales"));
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showProblem, setShowProblem] = useState(false);

  // Start fresh each time the dialog opens.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName("");
      setTemplate("sales");
      setStages(templateStages("sales"));
      setFocusKey(null);
      setCreating(false);
      setShowProblem(false);
    }
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Inside a dialog: dnd-kit's own KeyboardSensor never gets the arrow keys.
    useSensor(DialogKeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function pickTemplate(id: BoardTemplateId) {
    setTemplate(id);
    setStages(templateStages(id));
    setShowProblem(false);
  }

  function handleReorder(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setStages((current) => {
      const from = current.findIndex((s) => s.key === active.id);
      const to = current.findIndex((s) => s.key === over.id);
      return from < 0 || to < 0 ? current : arrayMove(current, from, to);
    });
  }

  function addStage() {
    const key = newKey();
    setStages((current) => [
      ...current,
      { key, name: "", color: ADDED_STAGE_COLORS[current.length % ADDED_STAGE_COLORS.length] },
    ]);
    setFocusKey(key);
  }

  const problem = stageListProblem(stages.map((s) => s.name));
  const trimmedName = name.trim();
  const currency = CURRENCIES.find((c) => c.code === defaultCurrency);
  const currencyLabel = currency ? `${currency.symbol} (${currency.label})` : defaultCurrency;

  async function handleCreate() {
    if (!trimmedName || creating) return;
    if (problem) {
      setShowProblem(true);
      return;
    }
    if (!user) return;
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) {
      toast.error(tPage("toastNotLinkedToAccount"));
      return;
    }
    setCreating(true);
    const db = createDataClient();
    const { data: pipeline, error } = await db
      .from("pipelines")
      .insert({ user_id: user.id, account_id: accountId, name: trimmedName })
      .select()
      .single();
    if (error || !pipeline) {
      toast.error(tPage("toastFailedCreatePipeline"));
      setCreating(false);
      return;
    }
    const created = pipeline as Pipeline;
    const pipelineId = created.id;
    const { error: stagesError } = await db.from("pipeline_stages").insert(stageRows(pipelineId, stages));
    if (stagesError) {
      // Don't leave a board with no stages behind: take it back out (best
      // effort) and keep the dialog open so they can try again.
      await db.from("pipelines").delete().eq("id", pipelineId);
      setCreating(false);
      toast.error(tPage("toastFailedCreatePipeline"));
      return;
    }
    setCreating(false);
    toast.success(tPage("toastPipelineCreated"));
    onOpenChange(false);
    onCreated(created);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90vh] gap-0 overflow-y-auto border-border bg-popover p-0 sm:max-w-xl"
        data-testid="add-board-dialog"
      >
        <DialogHeader className="border-b border-border px-6 py-5 pr-12">
          <DialogTitle className="text-lg font-bold text-popover-foreground">{t("title")}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t("description")}</DialogDescription>
        </DialogHeader>

        <form
          id="add-board-form"
          className="flex flex-col gap-5 px-6 py-5"
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-board-name" className="text-sm font-semibold text-foreground">
              {t("name")}
            </Label>
            <Input
              id="add-board-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("namePlaceholder")}
              autoFocus
              autoComplete="off"
              maxLength={80}
              className="h-10 border-border bg-background text-foreground max-md:h-11"
              data-testid="add-board-name"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span id="add-board-start-from" className="text-sm font-semibold text-foreground">
              {t("startFrom")}
            </span>
            <div role="radiogroup" aria-labelledby="add-board-start-from" className="grid gap-2 sm:grid-cols-3">
              {BOARD_TEMPLATES.map((tpl) => {
                const selected = tpl.id === template;
                const desc =
                  tpl.id === "blank"
                    ? t("blankDesc")
                    : tpl.stages.map((s) => t(`stageNames.${s.nameKey}`)).join(", ");
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => pickTemplate(tpl.id)}
                    data-testid={`add-board-template-${tpl.id}`}
                    className={cn(
                      "flex min-h-11 cursor-pointer flex-col gap-1 rounded-lg p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      selected
                        ? "border-2 border-primary bg-primary/10"
                        : "border border-border bg-background hover:bg-muted",
                    )}
                  >
                    <span className="text-sm font-semibold text-foreground">{t(`templates.${tpl.id}`)}</span>
                    <span className="text-xs leading-snug text-muted-foreground">{desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-foreground">
              {t("stages")} <span className="font-normal text-muted-foreground">{t("dragHint")}</span>
            </span>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleReorder}>
              <SortableContext items={stages.map((s) => s.key)} strategy={verticalListSortingStrategy}>
                <ol className="flex flex-col gap-2" data-testid="add-board-stages">
                  {stages.map((stage, index) => (
                    <StageRow
                      key={stage.key}
                      stage={stage}
                      index={index}
                      canRemove={stages.length > 1}
                      autoFocus={stage.key === focusKey}
                      invalid={showProblem && isBad(stage, stages)}
                      onRename={(value) =>
                        setStages((current) => current.map((s) => (s.key === stage.key ? { ...s, name: value } : s)))
                      }
                      onRemove={() => setStages((current) => current.filter((s) => s.key !== stage.key))}
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
            <Button
              type="button"
              variant="ghost"
              onClick={addStage}
              className="self-start cursor-pointer px-1 font-semibold text-primary hover:bg-transparent hover:text-primary/80"
              data-testid="add-board-add-stage"
            >
              <Plus className="size-4" aria-hidden />
              {t("addStage")}
            </Button>
            {showProblem && problem && problem !== "no-stages" && (
              <p className="text-sm text-destructive" role="alert" data-testid="add-board-stage-problem">
                {problem === "empty-name" ? t("emptyName") : t("duplicate")}
              </p>
            )}
          </div>

          <p className="text-xs text-muted-foreground" data-testid="add-board-currency-note">
            {t("currencyNote", { currency: currencyLabel })}
          </p>
        </form>

        <DialogFooter className="mx-0 mb-0 border-border px-6 py-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="cursor-pointer border-border text-muted-foreground hover:bg-muted"
            data-testid="add-board-cancel"
          >
            {t("cancel")}
          </Button>
          <Button
            type="submit"
            form="add-board-form"
            disabled={creating || !trimmedName}
            className="cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90"
            data-testid="add-board-create"
          >
            {creating ? t("creating") : t("create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** True when this stage is what blocks saving: unnamed, or named like another. */
function isBad(stage: DraftStage, all: DraftStage[]): boolean {
  const name = stage.name.trim().toLocaleLowerCase();
  if (!name) return true;
  return all.some((s) => s.key !== stage.key && s.name.trim().toLocaleLowerCase() === name);
}

function StageRow({
  stage,
  index,
  canRemove,
  autoFocus,
  invalid,
  onRename,
  onRemove,
}: {
  stage: DraftStage;
  index: number;
  canRemove: boolean;
  autoFocus: boolean;
  invalid: boolean;
  onRename: (value: string) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Boards.addDialog");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: stage.key });
  const label = stage.name.trim() || t("stageName", { number: index + 1 });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "flex items-center gap-2 rounded-lg border border-border bg-background pl-1 pr-1",
        isDragging && "relative z-10 shadow-lg",
      )}
      data-testid={`add-board-stage-${index}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:text-foreground active:cursor-grabbing max-md:size-11"
        aria-label={t("dragStage", { name: label })}
        data-testid={`add-board-stage-handle-${index}`}
      >
        <GripVertical className="size-4" aria-hidden />
      </button>
      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} aria-hidden />
      <Input
        value={stage.name}
        onChange={(e) => onRename(e.target.value)}
        placeholder={t("stagePlaceholder")}
        aria-label={t("stageName", { number: index + 1 })}
        aria-invalid={invalid || undefined}
        autoFocus={autoFocus}
        maxLength={60}
        className="h-9 flex-1 border-transparent bg-transparent text-sm text-foreground shadow-none focus-visible:border-border max-md:h-11"
        data-testid={`add-board-stage-name-${index}`}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={onRemove}
        disabled={!canRemove}
        aria-label={t("removeStage", { name: label })}
        className="cursor-pointer text-muted-foreground hover:text-destructive"
        data-testid={`add-board-stage-remove-${index}`}
      >
        <X className="size-4" aria-hidden />
      </Button>
    </li>
  );
}
