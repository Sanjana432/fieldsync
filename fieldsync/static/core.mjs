// Each task field is an independent last-writer-wins register.
export const FIELDS = Object.freeze(["title", "location", "status", "priority", "notes"]);
export const STATUSES = Object.freeze({todo: "To do", doing: "In progress", done: "Done", archived: "Archived"});
export const PRIORITIES = Object.freeze({normal: "Normal", urgent: "Urgent"});
export const MAX_TASKS = 160;
export const MAX_SNAPSHOT_BYTES = 512 * 1024;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const CLOCK_LIMIT = Number.MAX_SAFE_INTEGER;

function record(value) {
  return !!value && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function validValue(field, value) {
  if (typeof value !== "string") return false;
  if (field === "status") return Object.hasOwn(STATUSES, value);
  if (field === "priority") return Object.hasOwn(PRIORITIES, value);
  if (field === "notes") return value.length <= 480;
  return (field === "title" || field === "location") && value.trim().length > 0 && value.length <= 100;
}

export function emptyDocument() {
  return {version: 1, items: Object.create(null)};
}

export function readDocument(value) {
  if (!record(value) || value.version !== 1 || !record(value.items)) {
    throw new Error("Choose a FieldSync snapshot in version 1 format.");
  }
  const ids = Object.keys(value.items);
  if (ids.length > MAX_TASKS) throw new Error("A checklist can hold at most " + MAX_TASKS + " tasks.");
  const result = emptyDocument();
  for (const id of ids.sort()) {
    const item = value.items[id];
    if (!validId(id) || !record(item) || Object.keys(item).length !== FIELDS.length) {
      throw new Error("The snapshot contains an invalid task.");
    }
    const fields = Object.create(null);
    for (const field of FIELDS) {
      const register = Object.hasOwn(item, field) && item[field];
      if (!record(register) || !validValue(field, register.value) || !validId(register.actor)
          || !Number.isSafeInteger(register.clock) || register.clock < 0) {
        throw new Error("The snapshot contains an invalid task field.");
      }
      fields[field] = {value: register.value, clock: register.clock, actor: register.actor};
    }
    result.items[id] = fields;
  }
  return result;
}

function compareText(left, right) {
  return left === right ? 0 : left > right ? 1 : -1;
}

export function compareRegisters(left, right) {
  if (!left || !right) return left ? 1 : right ? -1 : 0;
  // The value tie-break also makes imported duplicate timestamps deterministic.
  return Math.sign(left.clock - right.clock) || compareText(left.actor, right.actor)
    || compareText(left.value, right.value);
}

export function clockOf(document) {
  let max = 0;
  for (const item of Object.values(document.items)) {
    for (const field of FIELDS) max = Math.max(max, item[field].clock);
  }
  return max;
}

export function edit(document, actor, id, patch) {
  if (!validId(actor) || !validId(id) || !record(patch)) throw new Error("Invalid device, task, or changes.");
  const old = document.items[id];
  if (!old && Object.keys(document.items).length === MAX_TASKS) {
    throw new Error("This checklist has reached its " + MAX_TASKS + "-task limit.");
  }
  if (!old && FIELDS.some(field => !Object.hasOwn(patch, field))) throw new Error("Enter all task fields.");
  const entries = Object.entries(patch);
  for (const [field, value] of entries) {
    if (!validValue(field, value)) throw new Error("Check the task fields and try again.");
  }
  const changed = entries.filter(([field, value]) => old?.[field]?.value !== value);
  if (!changed.length) return document;
  const previous = clockOf(document);
  if (previous === CLOCK_LIMIT) throw new Error("The checklist reached its logical-clock limit.");
  const next = Object.assign(Object.create(null), old);
  for (const [field, value] of changed) next[field] = {value, actor, clock: previous + 1};
  const items = Object.assign(Object.create(null), document.items);
  items[id] = next;
  return {version: 1, items};
}

export function merge(left, right) {
  const result = emptyDocument();
  const ids = [...new Set([...Object.keys(left.items), ...Object.keys(right.items)])].sort();
  if (ids.length > MAX_TASKS) throw new Error("Together, the snapshots exceed the " + MAX_TASKS + "-task limit.");
  for (const id of ids) {
    const a = left.items[id];
    const b = right.items[id];
    const fields = Object.create(null);
    for (const field of FIELDS) {
      fields[field] = compareRegisters(a?.[field], b?.[field]) >= 0 ? a[field] : b[field];
    }
    result.items[id] = fields;
  }
  return result;
}

export function changesSince(shared, device) {
  let changes = 0;
  for (const [id, item] of Object.entries(device.items)) {
    for (const field of FIELDS) {
      if (compareRegisters(item[field], shared.items[id]?.[field]) > 0) changes += 1;
    }
  }
  return changes;
}

export function describeMerge(shared, left, right) {
  const combined = merge(left, right);
  const conflicts = [];
  for (const [id, item] of Object.entries(combined.items)) {
    for (const field of FIELDS) {
      const a = left.items[id]?.[field];
      const b = right.items[id]?.[field];
      const old = shared.items[id]?.[field];
      if (a && b && a.value !== b.value && compareRegisters(a, old) > 0 && compareRegisters(b, old) > 0) {
        conflicts.push({id, field, title: item.title.value, left: a, right: b, winner: item[field] === a ? "field" : "desk"});
      }
    }
  }
  return {combined, conflicts};
}

export function readableValue(field, value) {
  if (field === "status") return STATUSES[value];
  if (field === "priority") return PRIORITIES[value];
  return value;
}
