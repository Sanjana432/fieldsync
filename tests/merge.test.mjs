import test from "node:test";
import assert from "node:assert/strict";
import {MAX_TASKS, emptyDocument, readDocument, edit, merge, clockOf, changesSince, describeMerge} from "../fieldsync/static/core.mjs";

const baseValues = {title: "Inspect bike shelter", location: "East gate", status: "todo", priority: "normal", notes: ""};
const base = edit(emptyDocument(), "seed", "shelter", baseValues);
const values = doc => Object.fromEntries(Object.entries(doc.items.shelter).map(([field, register]) => [field, register.value]));

test("same-field ties resolve by device ID, while other field changes both survive", () => {
  const field = edit(base, "field", "shelter", {status: "done", notes: "Bolts tightened."});
  const desk = edit(base, "desk", "shelter", {status: "doing", priority: "urgent"});
  assert.equal(clockOf(field), clockOf(desk));
  assert.equal(changesSince(base, field), 2);
  const receipt = describeMerge(base, field, desk);
  assert.equal(receipt.conflicts.length, 1);
  assert.equal(receipt.conflicts[0].field, "status");
  assert.equal(receipt.conflicts[0].winner, "field");
  assert.deepEqual(values(receipt.combined), {...baseValues, status: "done", priority: "urgent", notes: "Bolts tightened."});
  assert.deepEqual(merge(desk, field), receipt.combined);
});

test("merge is idempotent, commutative, and associative across three devices", () => {
  const field = edit(base, "field", "shelter", {status: "done"});
  const desk = edit(base, "desk", "shelter", {priority: "urgent"});
  const night = edit(edit(base, "night", "shelter", {status: "doing"}), "night", "shelter", {status: "archived"});
  const expected = merge(field, merge(desk, night));
  for (const [a, b, c] of [[field, desk, night], [field, night, desk], [desk, field, night],
    [desk, night, field], [night, field, desk], [night, desk, field]]) {
    assert.deepEqual(merge(merge(a, b), c), expected);
    assert.deepEqual(merge(a, merge(b, c)), expected);
  }
  assert.deepEqual(merge(expected, expected), expected);
  assert.equal(changesSince(expected, expected), 0);
});

test("new writes advance above imported versions", () => {
  const incoming = edit(edit(base, "field", "shelter", {status: "doing"}), "field", "shelter", {status: "done"});
  const local = edit(merge(base, incoming), "desk", "shelter", {status: "todo"});
  assert.equal(clockOf(local), clockOf(incoming) + 1);
  assert.equal(values(merge(incoming, local)).status, "todo");
  assert.strictEqual(edit(local, "desk", "shelter", {status: "todo"}), local);
});

test("one-sided and identical updates do not count as competing edits", () => {
  const field = edit(base, "field", "shelter", {status: "done", notes: "Fixed."});
  const desk = edit(base, "desk", "shelter", {status: "done"});
  assert.equal(describeMerge(base, field, desk).conflicts.length, 0);
});

test("independent new tasks survive transfer, including prototype-shaped task ID", () => {
  const field = edit(base, "field", "__proto__", baseValues);
  const desk = edit(base, "desk", "north-gate", {...baseValues, status: "doing"});
  const joined = merge(field, desk);
  const roundTrip = readDocument(JSON.parse(JSON.stringify(joined)));
  assert.deepEqual(Object.keys(roundTrip.items), ["__proto__", "north-gate", "shelter"]);
  assert.deepEqual(joined, roundTrip);
  assert.equal(Object.getPrototypeOf(roundTrip.items), null);
});

test("equal actor and clock in imported snapshots still resolve deterministically", () => {
  const a = edit(base, "same-device", "shelter", {notes: "A"});
  const z = edit(base, "same-device", "shelter", {notes: "Z"});
  assert.equal(values(merge(a, z)).notes, "Z");
  assert.deepEqual(merge(a, z), merge(z, a));
});

test("validate snapshots and reject incomplete or out-of-range fields", () => {
  assert.throws(() => readDocument({version: 2, items: {}}), /version 1/);
  const broken = JSON.parse(JSON.stringify(base));
  broken.items.shelter.status.value = "unexpected";
  assert.throws(() => readDocument(broken), /invalid task field/);
  broken.items.shelter.status.value = "doing";
  broken.items.shelter.status.clock = -1;
  assert.throws(() => readDocument(broken), /invalid task field/);
  assert.throws(() => edit(base, "field", "other", {title: "Missing other fields"}), /Enter all/);
});

test("an oversized merge is rejected without changing either device", () => {
  let full = emptyDocument();
  for (let i = 0; i < MAX_TASKS; i += 1) full = edit(full, "field", "task-" + i, baseValues);
  const extra = edit(emptyDocument(), "desk", "one-more", baseValues);
  assert.throws(() => merge(full, extra), /exceed/);
  assert.equal(Object.keys(full.items).length, MAX_TASKS);
  assert.throws(() => edit(full, "field", "extra", baseValues), /reached/);
});
