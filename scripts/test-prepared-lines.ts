import { test } from "node:test";
import assert from "node:assert/strict";
import { spellEvidence, type TraceEvidence } from "../src/lib/photo-workspace/model-trace";
import { keepUnchangedRows } from "../src/lib/photo-workspace/prepared-line-trace";

// A five-character stand-in font: each mark is a list of ink pixels in its own cell.
const INK: Record<string, [number, number][]> = {
  "|": Array.from({ length: 12 }, (_, y) => [1, y + 2] as [number, number]),
  "_": Array.from({ length: 5 }, (_, x) => [x, 15] as [number, number]),
  "=": Array.from({ length: 8 }, (_, x) => [[x, 6], [x, 10]] as [number, number][]).flat(),
};
const ADVANCE: Record<string, number> = { "\u3000": 11, " ": 5, "|": 4, "_": 5, "=": 8, "\u200a": 1 };
const measure = (text: string) => [...text].reduce((sum, char) => sum + ADVANCE[char], 0);
globalThis.document = {
  createElement: () => {
    const canvas = { width: 0, height: 0, getContext: () => context };
    let char = "";
    const context = {
      fillRect() {}, fillText: (c: string) => { char = c; },
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4).fill(255);
        for (const [x, y] of INK[char] ?? []) if (x < w && y < h) data[(y * w + x) * 4] = 0;
        return { data };
      },
    };
    return canvas;
  },
} as unknown as Document;

const vocabulary = ["\u3000", " ", "|", "_", "="], CLASSES = 322;
/** One row whose guide has the given marks; the model itself is undecided between all characters. */
function evidence(marks: { char: string; x: number }[], width = 60): TraceEvidence {
  const guide = new Float32Array(width * 18), blank = new Float32Array(width * 3), chars = new Float32Array(width * CLASSES);
  for (const { char, x } of marks) for (const [dx, y] of INK[char]) guide[Math.round((y * 18) / 17) * width + x + dx] = 1;
  blank.fill(1 / 3);
  for (let p = 0; p < width; p++) chars.fill(1 / 3, p * CLASSES, p * CLASSES + 3);
  return { width, rows: 1, guide, blank, chars, vocabulary, advances: vocabulary.map((c) => ADVANCE[c]) };
}
const places = (line: string) => {
  let x = 0;
  return [...line].flatMap((char) => { const at = x; x += ADVANCE[char]; return /\s/u.test(char) ? [] : [{ char, x: at }]; });
};

test("a row is spelled with the marks its guide shows, where it shows them", () => {
  assert.deepEqual(places(spellEvidence(evidence([{ char: "|", x: 11 }, { char: "_", x: 31 }]), { fitWeight: 1 })), [{ char: "|", x: 11 }, { char: "_", x: 31 }]);
});
test("an empty guide gives an empty row, not filler marks", () => {
  assert.equal(spellEvidence(evidence([]), { fitWeight: 1 }), "");
});
test("ruled-out characters are never used, and ruling out all of them is refused", () => {
  assert.ok(!spellEvidence(evidence([{ char: "|", x: 11 }]), { fitWeight: 1, avoidCharacters: "|" }).includes("|"));
  assert.throws(() => spellEvidence(evidence([]), { fitWeight: 1, avoidCharacters: "|_=" }));
});
test("gaps use U+3000 and single U+0020 only; U+200A needs fineGaps", () => {
  for (let x = 0; x < 45; x++) {
    const line = spellEvidence(evidence([{ char: "|", x }]), { fitWeight: 1 });
    assert.ok(!line.startsWith(" ") && !line.includes("  ") && !line.includes("\u200a"), JSON.stringify(line));
    const fine = spellEvidence(evidence([{ char: "|", x }]), { fitWeight: 1, fineGaps: true });
    assert.deepEqual(places(fine).map((mark) => mark.char), ["|"]);
    assert.ok(Math.abs(places(fine)[0].x - x) <= 1, `${x} -> ${places(fine)[0].x}`);
  }
});
test("a mark carried from a neighbouring frame decides between equal choices but cannot invent ink", () => {
  const tie = evidence([{ char: "_", x: 11 }]);
  const at = (x: number) => places(spellEvidence(tie, { fitWeight: 0.1, fineGaps: true, prior: [{ text: "_", x, row: 0 }], priorWeight: 5 }));
  assert.equal(at(11)[0].x, 11);
  assert.deepEqual(places(spellEvidence(evidence([]), { fitWeight: 1, prior: [{ text: "|", x: 22, row: 0 }], priorWeight: 50 })), []);
});
test("rows whose marks stay keep their exact bytes; changed rows take the new text", () => {
  const before = "\u3000 |\u200a_\n |\n\u3000|", after = "\u200a".repeat(16) + "| _".replace(" ", "\u200a") + "\n" + "\u200a".repeat(5) + "|\n _\n|";
  assert.equal(keepUnchangedRows(before, after, measure), "\u3000 |\u200a_\n |\n _\n|");
});
test("a cost per mark removes a weak small mark and keeps a well supported long one", () => {
  const weak = evidence([{ char: "|", x: 11 }]);
  for (let x = 31; x < 36; x++) weak.guide[Math.round((15 * 18) / 17) * weak.width + x] = 1;
  const chars = (markCost: number) => places(spellEvidence(weak, { fitWeight: 0.3, markCost })).map((mark) => mark.char);
  assert.deepEqual(chars(0), ["|", "_"]);
  assert.deepEqual(chars(4), ["|"]);
});
