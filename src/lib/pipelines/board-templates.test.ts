import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOARD_TEMPLATES, boardTemplate, stageListProblem, stageRows } from "./board-templates";

describe("board templates", () => {
  it("offers Sales, Renewals and Blank with the agreed stages", () => {
    expect(BOARD_TEMPLATES.map((t) => t.id)).toEqual(["sales", "renewals", "blank"]);
    expect(boardTemplate("sales").stages.map((s) => s.nameKey)).toEqual([
      "new",
      "contacted",
      "callBooked",
      "proposalSent",
      "won",
      "lost",
    ]);
    expect(boardTemplate("renewals").stages.map((s) => s.nameKey)).toEqual([
      "dueSoon",
      "reminded",
      "renewed",
      "notRenewing",
    ]);
    expect(boardTemplate("blank").stages.map((s) => s.nameKey)).toEqual(["toDo", "done"]);
  });

  it("has a translated name for every stage in every language", () => {
    for (const locale of ["en", "es", "ko", "pt"]) {
      const messages = JSON.parse(readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"));
      const names = messages.Boards.addDialog.stageNames as Record<string, string>;
      for (const t of BOARD_TEMPLATES) {
        for (const s of t.stages) expect(names[s.nameKey], `${locale} ${s.nameKey}`).toBeTruthy();
      }
    }
  });

  it("uses valid hex colours", () => {
    for (const t of BOARD_TEMPLATES) {
      for (const s of t.stages) expect(s.color).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe("stageListProblem", () => {
  it("accepts named, distinct stages", () => {
    expect(stageListProblem(["New", "Won"])).toBeNull();
  });

  it("needs at least one stage", () => {
    expect(stageListProblem([])).toBe("no-stages");
  });

  it("needs every stage named", () => {
    expect(stageListProblem(["New", "  "])).toBe("empty-name");
  });

  it("refuses two stages with the same name, ignoring case and spaces", () => {
    expect(stageListProblem(["New", " new "])).toBe("duplicate");
  });

  it("reports a missing name before a duplicate", () => {
    expect(stageListProblem(["A", "a", ""])).toBe("empty-name");
  });
});

describe("stageRows", () => {
  it("numbers stages in the order shown and trims names", () => {
    expect(
      stageRows("p1", [
        { name: " Due soon ", color: "#f59e0b" },
        { name: "Renewed", color: "#22c55e" },
      ]),
    ).toEqual([
      { pipeline_id: "p1", name: "Due soon", color: "#f59e0b", position: 0 },
      { pipeline_id: "p1", name: "Renewed", color: "#22c55e", position: 1 },
    ]);
  });
});
