import { describe, expect, it } from "vitest";
import type { Draft, Finding, FindingKind, Rule, Span } from "../src/core/index.ts";
import { SAMPLE } from "../src/web/sample.ts";
import { acceptAllSuggestions, createState, ignore, result, toggle } from "../src/web/state.ts";
import type { KeyInput, Row } from "../src/web/workspace.ts";
import {
  actionForShortcut,
  actionsFor,
  applyAction,
  excerptOf,
  filterCounts,
  filterRows,
  keepSelection,
  moveSelection,
  rowsOf,
  shortcutOf,
} from "../src/web/workspace.ts";

function fakeRule(id: string, kind: FindingKind, span: Span, replacements: string[] = []): Rule {
  return {
    id,
    name: id,
    category: "filler",
    kind,
    signal: "strong",
    summary: "",
    why: "",
    examples: [],
    detect(): Draft[] {
      return [
        {
          span,
          message: `${id} message`,
          options: replacements.map((r) => ({
            label: r || "remove",
            edit: { start: span.start, end: span.end, replacement: r },
          })),
        },
      ];
    },
  };
}

//            0123456789012345678901234
const TEXT = "alpha beta gamma delta";
const rules = [
  fakeRule("fix-a", "fix", { start: 0, end: 6 }, [""]),
  fakeRule("sug-b", "suggestion", { start: 6, end: 10 }, ["B1", "B2"]),
  fakeRule("sug-c", "suggestion", { start: 8, end: 16 }, ["C"]),
  fakeRule("flag-d", "flag", { start: 17, end: 22 }),
];

const rowOf = (rows: Row[], id: string): Row => {
  const row = rows.find((r) => r.finding.id === id);
  if (!row) throw new Error(`no row ${id}`);
  return row;
};

describe("rowsOf", () => {
  it("lists findings in text order with what happened to each", () => {
    const s = createState(TEXT, rules);
    expect(rowsOf(s, result(s)).map((r) => [r.finding.id, r.state])).toEqual([
      ["fix-a@0", "applied"],
      ["sug-b@6", "pending"],
      ["sug-c@8", "pending"],
      ["flag-d@17", "pending"],
    ]);
  });

  it("names the finding that blocks a chosen suggestion", () => {
    const s = acceptAllSuggestions(createState(TEXT, rules));
    const c = rowOf(rowsOf(s, result(s)), "sug-c@8");
    expect([c.state, c.blockedBy]).toEqual(["blocked", "sug-b@6"]);
  });

  it("leaves out findings hidden inside a deletion", () => {
    const covering = [
      fakeRule("cut", "suggestion", { start: 0, end: 16 }, [""]),
      fakeRule("inner", "flag", { start: 6, end: 10 }),
    ];
    const s = toggle(createState(TEXT, covering), "cut@0", 0);
    expect(rowsOf(s, result(s)).map((r) => r.finding.id)).toEqual(["cut@0"]);
  });
});

describe("filters", () => {
  it("counts the example as the tabs show it: all 25, fixes 1, suggestions 16, review 8", () => {
    const s = createState(SAMPLE);
    expect(filterCounts(rowsOf(s, result(s)))).toEqual({
      all: 25,
      fix: 1,
      suggestion: 16,
      flag: 8,
    });
  });

  it("keeps ignored rows in the list and in the count", () => {
    const s = ignore(createState(TEXT, rules), "flag-d@17");
    const rows = rowsOf(s, result(s));
    expect(filterCounts(rows)).toEqual({ all: 4, fix: 1, suggestion: 2, flag: 1 });
    expect(filterRows(rows, "flag").map((r) => r.state)).toEqual(["ignored"]);
  });

  it("filters by kind and keeps text order", () => {
    const s = createState(TEXT, rules);
    const rows = rowsOf(s, result(s));
    expect(filterRows(rows, "suggestion").map((r) => r.finding.id)).toEqual(["sug-b@6", "sug-c@8"]);
    expect(filterRows(rows, "all")).toEqual(rows);
    expect(filterRows(rows, "all")).not.toBe(rows);
  });
});

describe("selection", () => {
  const ids = ["a", "b", "c"];

  it("keeps the selected finding while it is listed, else takes the first", () => {
    expect(keepSelection(ids, "b")).toBe("b");
    expect(keepSelection(ids, "z")).toBe("a");
    expect(keepSelection(ids, null)).toBe("a");
    expect(keepSelection([], "a")).toBeNull();
  });

  it("moves by rows and stops at the ends", () => {
    expect(moveSelection(ids, "a", 1)).toBe("b");
    expect(moveSelection(ids, "b", -1)).toBe("a");
    expect(moveSelection(ids, "c", 1)).toBe("c");
    expect(moveSelection(ids, "a", -1)).toBe("a");
    expect(moveSelection(ids, "a", 10)).toBe("c");
  });

  it("starts from the first row going down and the last going up", () => {
    expect(moveSelection(ids, null, 1)).toBe("a");
    expect(moveSelection(ids, "gone", -1)).toBe("c");
    expect(moveSelection([], null, 1)).toBeNull();
  });
});

describe("actions", () => {
  it("offers options, Undo once chosen, then Ignore on a suggestion", () => {
    const s = createState(TEXT, rules);
    const pending = rowOf(rowsOf(s, result(s)), "sug-b@6");
    expect(actionsFor(pending, s)).toEqual([
      { type: "choose", index: 0, label: "B1", pressed: false },
      { type: "choose", index: 1, label: "B2", pressed: false },
      { type: "ignore" },
    ]);
    const chosen = toggle(s, "sug-b@6", 1);
    const accepted = rowOf(rowsOf(chosen, result(chosen)), "sug-b@6");
    expect(actionsFor(accepted, chosen).map((a) => a.type)).toEqual([
      "choose",
      "choose",
      "undo",
      "ignore",
    ]);
    expect(actionsFor(accepted, chosen)[1]).toMatchObject({ pressed: true });
  });

  it("offers Undo or Redo on a fix, Ignore on a flag, Undo on an ignored row", () => {
    const s = createState(TEXT, rules);
    const rows = rowsOf(s, result(s));
    expect(actionsFor(rowOf(rows, "fix-a@0"), s)).toEqual([{ type: "undo", redo: false }]);
    expect(actionsFor(rowOf(rows, "flag-d@17"), s)).toEqual([{ type: "ignore" }]);
    const undone = toggle(s, "fix-a@0");
    expect(actionsFor(rowOf(rowsOf(undone, result(undone)), "fix-a@0"), undone)).toEqual([
      { type: "undo", redo: true },
    ]);
    const quiet = ignore(s, "flag-d@17");
    expect(actionsFor(rowOf(rowsOf(quiet, result(quiet)), "flag-d@17"), quiet)).toEqual([
      { type: "undo", redo: false },
    ]);
  });

  it("applies each action to the state", () => {
    const s = createState(TEXT, rules);
    const rows = rowsOf(s, result(s));
    const b = rowOf(rows, "sug-b@6");
    const chosen = applyAction(s, b, { type: "choose", index: 1, label: "B2", pressed: false });
    expect(result(chosen).text).toBe("B2 gamma delta");
    const back = applyAction(chosen, rowOf(rowsOf(chosen, result(chosen)), "sug-b@6"), {
      type: "undo",
      redo: false,
    });
    expect(back.choices.has("sug-b@6")).toBe(false);

    const quiet = applyAction(s, rowOf(rows, "flag-d@17"), { type: "ignore" });
    expect(quiet.ignored.has("flag-d@17")).toBe(true);
    const restored = applyAction(quiet, rowOf(rowsOf(quiet, result(quiet)), "flag-d@17"), {
      type: "undo",
      redo: false,
    });
    expect(restored.ignored.has("flag-d@17")).toBe(false);

    const undone = applyAction(s, rowOf(rows, "fix-a@0"), { type: "undo", redo: false });
    expect(result(undone).text).toBe(TEXT);
    const redone = applyAction(undone, rowOf(rowsOf(undone, result(undone)), "fix-a@0"), {
      type: "undo",
      redo: true,
    });
    expect(result(redone).text).toBe("beta gamma delta");
  });
});

describe("shortcutOf", () => {
  const press = (key: string, extra: Partial<KeyInput> = {}) =>
    shortcutOf({
      key,
      code: "",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      isComposing: false,
      editable: false,
      ...extra,
    });

  it("maps the letter keys, digits and arrows", () => {
    expect(press("j")).toEqual({ type: "move", delta: 1 });
    expect(press("k")).toEqual({ type: "move", delta: -1 });
    expect(press("ArrowDown")).toEqual({ type: "move", delta: 1 });
    expect(press("ArrowUp")).toEqual({ type: "move", delta: -1 });
    expect(press("1")).toEqual({ type: "option", index: 0 });
    expect(press("3")).toEqual({ type: "option", index: 2 });
    expect(press("a")).toEqual({ type: "option", index: 0 });
    expect(press("i")).toEqual({ type: "ignore" });
    expect(press("u")).toEqual({ type: "undo" });
    expect(press("e")).toEqual({ type: "edit" });
    expect(press("c")).toEqual({ type: "copy" });
    expect(press("?")).toEqual({ type: "keys" });
    expect(press("J")).toEqual({ type: "move", delta: 1 });
  });

  it("ignores other keys", () => {
    for (const key of ["4", "x", "Enter", " ", "Tab", "Escape", "ArrowLeft", "/"]) {
      expect(press(key), key).toBeNull();
    }
  });

  it("does nothing with Ctrl, Cmd or Alt held, while composing, or in a field", () => {
    expect(press("c", { ctrlKey: true })).toBeNull();
    expect(press("c", { metaKey: true })).toBeNull();
    expect(press("j", { altKey: true })).toBeNull();
    expect(press("j", { isComposing: true })).toBeNull();
    expect(press("j", { editable: true })).toBeNull();
    expect(press("?", { editable: true })).toBeNull();
  });

  it("falls back to the physical key on layouts without Latin letters", () => {
    // Cyrillic layout: the J key types "о".
    expect(press("о", { code: "KeyJ" })).toEqual({ type: "move", delta: 1 });
    // AZERTY: the 1 key types "&" without Shift.
    expect(press("&", { code: "Digit1" })).toEqual({ type: "option", index: 0 });
    // A Latin layout keeps its own letters: Dvorak's J position types "h".
    expect(press("h", { code: "KeyJ" })).toBeNull();
    // "?" is read from the key only.
    expect(press(",", { code: "Slash" })).toBeNull();
  });
});

describe("actionForShortcut", () => {
  const s = createState(TEXT, rules);
  const rows = rowsOf(s, result(s));

  it("finds the matching action, or nothing", () => {
    const b = rowOf(rows, "sug-b@6");
    expect(actionForShortcut({ type: "option", index: 1 }, b, s)).toMatchObject({ index: 1 });
    expect(actionForShortcut({ type: "option", index: 2 }, b, s)).toBeNull();
    expect(actionForShortcut({ type: "undo" }, b, s)).toBeNull();
    expect(actionForShortcut({ type: "ignore" }, b, s)).toEqual({ type: "ignore" });
    expect(actionForShortcut({ type: "ignore" }, rowOf(rows, "fix-a@0"), s)).toBeNull();
  });

  it("takes an ignore back with i as well as u", () => {
    const quiet = ignore(s, "flag-d@17");
    const row = rowOf(rowsOf(quiet, result(quiet)), "flag-d@17");
    expect(actionForShortcut({ type: "ignore" }, row, quiet)).toEqual({
      type: "undo",
      redo: false,
    });
    expect(actionForShortcut({ type: "undo" }, row, quiet)).toEqual({ type: "undo", redo: false });
  });
});

describe("excerptOf", () => {
  it("puts the matched words on one line", () => {
    const f = createState(TEXT, rules).analysis.findings[0] as Finding;
    const excerpt = ["  In conclusion,", "  it  works "].join("\n");
    expect(excerptOf({ ...f, excerpt })).toBe("In conclusion, it works");
  });
});
