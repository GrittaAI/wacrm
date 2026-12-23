import { describe, expect, it } from "vitest";
import { boardHref, openCountsByBoard, opportunityBoardName, orderBoards, selectBoard } from "./boards";

const opp = { id: "opp", name: "Opportunity", created_at: "2026-12-10T00:00:00Z", is_enquiries: true };
const renewals = { id: "ren", name: "Renewals", created_at: "2026-12-12T00:00:00Z", is_enquiries: false };
const sales = { id: "sal", name: "Sales", created_at: "2026-11-01T00:00:00Z" };

describe("boardHref", () => {
  it("links the Opportunity board as plain /boards", () => {
    expect(boardHref()).toBe("/boards");
    expect(boardHref(null)).toBe("/boards");
    expect(boardHref("opp", "opp")).toBe("/boards");
  });

  it("links other boards with ?board=", () => {
    expect(boardHref("ren", "opp")).toBe("/boards?board=ren");
    expect(boardHref("a b")).toBe("/boards?board=a%20b");
  });
});

describe("orderBoards", () => {
  it("puts the Opportunity board first and the rest oldest first", () => {
    const { opportunity, others } = orderBoards([renewals, opp, sales]);
    expect(opportunity?.id).toBe("opp");
    expect(others.map((b) => b.id)).toEqual(["sal", "ren"]);
  });

  it("copes with an account that has no Opportunity board yet", () => {
    const { opportunity, others } = orderBoards([renewals]);
    expect(opportunity).toBeNull();
    expect(others.map((b) => b.id)).toEqual(["ren"]);
  });
});

describe("selectBoard", () => {
  const boards = [opp, renewals, sales];

  it("opens the Opportunity board with no param", () => {
    expect(selectBoard(null, boards)).toEqual({ kind: "opportunity" });
    expect(selectBoard("", boards)).toEqual({ kind: "opportunity" });
  });

  it("opens the Opportunity board by its own id", () => {
    expect(selectBoard("opp", boards)).toEqual({ kind: "opportunity" });
  });

  it("opens another board by id", () => {
    expect(selectBoard("ren", boards)).toEqual({ kind: "board", board: renewals });
  });

  it("reports a board the account doesn't have", () => {
    expect(selectBoard("gone", boards)).toEqual({ kind: "missing" });
  });
});

describe("opportunityBoardName", () => {
  it("shows the translated title while the board has the app's default name", () => {
    expect(opportunityBoardName("Opportunity", "Oportunidad")).toBe("Oportunidad");
    expect(opportunityBoardName("Enquiries", "기회")).toBe("기회");
    expect(opportunityBoardName(" Opportunity ", "Oportunidade")).toBe("Oportunidade");
    expect(opportunityBoardName(undefined, "Opportunity")).toBe("Opportunity");
    expect(opportunityBoardName("", "Opportunity")).toBe("Opportunity");
  });

  it("shows a coach's own name as they wrote it", () => {
    expect(opportunityBoardName("My leads", "Oportunidad")).toBe("My leads");
    expect(opportunityBoardName("opportunity pipeline", "Oportunidad")).toBe("opportunity pipeline");
  });
});

describe("openCountsByBoard", () => {
  it("gives every board a count, 0 when it has no open cards", () => {
    const counts = openCountsByBoard([opp, renewals, sales], [
      { pipeline_id: "opp", open_count: 3 },
      { pipeline_id: "ren", open_count: "12" },
      { pipeline_id: "gone", open_count: 5 },
    ]);
    expect([...counts.entries()]).toEqual([
      ["opp", 3],
      ["ren", 12],
      ["sal", 0],
    ]);
  });
});
