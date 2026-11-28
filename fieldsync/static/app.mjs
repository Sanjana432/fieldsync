import {
  FIELDS, STATUSES, PRIORITIES, MAX_SNAPSHOT_BYTES, readDocument, emptyDocument,
  clockOf, edit, merge, changesSince, describeMerge, readableValue,
} from "./core.mjs";

const STORAGE_KEY = "fieldsync-checklist-v1";
const sides = ["field", "desk"];
const names = {field: "Field device", desk: "Dispatch desk"};
const fieldLabels = {title: "Task", location: "Location", status: "Status", priority: "Priority", notes: "Notes"};
const defaults = {title: "", location: "", status: "todo", priority: "normal", notes: ""};
const byId = id => document.getElementById(id);
const views = {};
let state;
let localSaved = true;
let locked = false;
let receipt = null;

function element(tag, text, classes) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (classes) node.className = classes;
  return node;
}

function code() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function freshState() {
  const tasks = [
    ["lighting", "Replace west corridor light", "Main library · Level 2", "Check the fixture above the stairs.", "todo"],
    ["door", "Adjust workshop door closer", "Engineering · Shop entrance", "The door closes too quickly.", "doing"],
    ["signage", "Refit bicycle-lane sign", "South gate · Cycle path", "Bring an adjustable spanner.", "todo"],
  ];
  const shared = tasks.reduce((doc, [id, title, location, notes, status]) => edit(
    doc, "seed", id, {title, location, notes, status, priority: "normal"},
  ), emptyDocument());
  return {
    version: 1, actors: {field: "field-" + code(), desk: "desk-" + code()},
    shared, docs: {field: shared, desk: shared},
  };
}

function loadState(raw) {
  const data = JSON.parse(raw);
  if (data?.version !== 1 || sides.some(side => !new RegExp("^" + side + "-[a-f0-9]{32}$").test(data.actors?.[side]))) {
    throw new Error("The saved checklist could not be read.");
  }
  return {
    version: 1, actors: {...data.actors}, shared: readDocument(data.shared),
    docs: Object.fromEntries(sides.map(side => [side, readDocument(data.docs?.[side])])),
  };
}

function storageLock(callback) {
  return navigator.locks ? navigator.locks.request(STORAGE_KEY, callback) : Promise.resolve().then(callback);
}

function loadLatest() {
  const snapshot = localStorage.getItem(STORAGE_KEY);
  return snapshot ? loadState(snapshot) : state;
}

function say(text, error = false) {
  const target = byId("message");
  target.hidden = !text;
  target.dataset.error = String(error);
  target.textContent = text;
}

async function update(transform, after) {
  if (locked) return;
  locked = true;
  try {
    await storageLock(() => {
      const current = localSaved ? loadLatest() : state;
      const next = transform(current);
      if (localSaved) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      state = next;
      after?.();
    });
  } catch (error) {
    say(error.name === "QuotaExceededError" ? "This browser has no space to save changes. Export your current checklist before clearing space." : error.message, true);
  } finally {
    locked = false;
    render();
  }
}

function createEditor(view) {
  for (const field of FIELDS) {
    const label = element("label", fieldLabels[field]);
    const options = field === "status" ? STATUSES : field === "priority" ? PRIORITIES : null;
    const input = element(options ? "select" : field === "notes" ? "textarea" : "input");
    input.name = field;
    input.setAttribute("aria-label", names[view.side] + " " + fieldLabels[field].toLowerCase());
    if (options) {
      for (const [value, text] of Object.entries(options)) {
        const option = element("option", text);
        option.value = value;
        input.append(option);
      }
    } else {
      input.maxLength = field === "notes" ? 480 : 100;
      input.required = field !== "notes";
      if (field === "notes") input.rows = 2;
    }
    input.addEventListener("input", () => {
      const draft = {...view.drafts.get(view.selected)};
      const original = valuesFor(view)[field];
      if (input.value === original) delete draft[field];
      else draft[field] = input.value;
      view.drafts.set(view.selected, draft);
      changed(view);
    });
    view.inputs[field] = input;
    label.append(input);
    view.host.querySelector(".editor-fields").append(label);
  }
}

function setupBoard(side) {
  const host = byId("device-template").content.firstElementChild.cloneNode(true);
  host.dataset.side = side;
  const heading = host.querySelector("h2");
  heading.textContent = names[side];
  heading.id = "heading-" + side;
  host.setAttribute("aria-labelledby", heading.id);
  const view = {side, host, selected: "lighting", drafts: new Map(), inputs: {}};
  views[side] = view;
  createEditor(view);
  host.querySelector(".create-task").addEventListener("click", () => {
    view.selected = "";
    renderBoard(view);
    view.inputs.title.focus();
  });
  host.querySelector(".editor").addEventListener("submit", event => {
    event.preventDefault();
    save(view);
  });
  host.querySelector(".export").addEventListener("click", () => exportFile(side));
  const file = host.querySelector(".snapshot");
  host.querySelector(".import").addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const chosen = file.files[0];
    file.value = "";
    if (!chosen) return;
    try {
      if (chosen.size > MAX_SNAPSHOT_BYTES) throw new Error("Choose a snapshot under 512 KiB.");
      const imported = readDocument(JSON.parse(await chosen.text()));
      await update(current => ({
        ...current, docs: {...current.docs, [side]: merge(current.docs[side], imported)},
      }), () => say("Snapshot merged into " + names[side] + "."));
    } catch (error) {
      say(error instanceof SyntaxError ? "The snapshot is not valid JSON." : error.message, true);
    }
  });
  byId("checklists").append(host);
}

function valuesFor(view) {
  const item = state.docs[view.side].items[view.selected];
  if (!item) return defaults;
  return Object.fromEntries(FIELDS.map(field => [field, item[field].value]));
}

function changed(view) {
  const draft = view.drafts.get(view.selected);
  const dirty = !!draft && Object.keys(draft).length > 0;
  view.host.querySelector(".save").disabled = !!view.selected && !dirty;
  view.host.querySelector(".draft-state").textContent = dirty ? "Unsaved changes" : view.selected ? "Saved on this device" : "";
}

async function save(view) {
  const selected = view.selected;
  const id = selected || "task-" + code();
  const draft = view.drafts.get(selected);
  const patch = selected ? {...draft} : {...defaults, ...draft};
  for (const field of ["title", "location"]) {
    if (Object.hasOwn(patch, field)) patch[field] = patch[field].trim();
  }
  await update(current => ({
    ...current, docs: {...current.docs, [view.side]: edit(current.docs[view.side], current.actors[view.side], id, patch)},
  }), () => {
    if (view.drafts.get(selected) === draft) view.drafts.delete(selected);
    if (view.selected === selected) view.selected = id;
    say("Saved changes to " + names[view.side] + ".");
  });
}

function renderBoard(view) {
  const doc = state.docs[view.side];
  const pending = changesSince(state.shared, doc);
  const indicator = view.host.querySelector(".device-state");
  indicator.textContent = pending ? pending + (pending === 1 ? " field to sync" : " fields to sync") : "Up to date";
  indicator.dataset.pending = String(!!pending);
  const tasks = view.host.querySelector(".task-list");
  const focused = tasks.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  const scroll = tasks.scrollTop;
  tasks.replaceChildren();
  const entries = Object.entries(doc.items).sort(([idA, a], [idB, b]) => {
    // Checklist order groups open work first, then preserves task ID order.
    const aClosed = a.status.value === "done" || a.status.value === "archived";
    const bClosed = b.status.value === "done" || b.status.value === "archived";
    return Number(aClosed) - Number(bClosed) || (idA > idB ? 1 : -1);
  });
  if (view.selected && !doc.items[view.selected]) view.selected = entries[0]?.[0] || "";
  let restore;
  for (const [id, record] of entries) {
    const li = element("li");
    const button = element("button", undefined, "task");
    button.type = "button";
    button.dataset.id = id;
    button.setAttribute("aria-pressed", String(view.selected === id));
    const badge = element("span", STATUSES[record.status.value], "status-chip");
    badge.dataset.status = record.status.value;
    const location = record.location.value + (record.priority.value === "urgent" ? " · Urgent" : "");
    button.append(element("strong", record.title.value), element("span", location), badge);
    button.addEventListener("click", () => {
      view.selected = id;
      renderBoard(view);
    });
    li.append(button);
    tasks.append(li);
    if (id === focused) restore = button;
  }
  tasks.scrollTop = scroll;
  restore?.focus({preventScroll: true});

  view.host.querySelector(".editor-title").textContent = view.selected ? "Edit work order" : "New work order";
  const values = {...valuesFor(view), ...view.drafts.get(view.selected)};
  for (const field of FIELDS) {
    if (view.inputs[field].value !== values[field]) view.inputs[field].value = values[field];
  }
  changed(view);
}

function renderReceipt() {
  byId("receipt").hidden = !receipt;
  if (!receipt) return;
  const conflicts = receipt.conflicts;
  const count = conflicts.length;
  byId("receipt-summary").textContent = count
    ? "Both checklists now match. " + count + (count === 1 ? " field had" : " fields had") + " competing edits."
    : "Both checklists now match. Changes to separate fields were combined.";
  const list = byId("conflict-list");
  const details = byId("conflicts");
  details.hidden = count === 0;
  list.replaceChildren(...conflicts.map(item => {
    const winner = item.winner === "field" ? item.left : item.right;
    const loser = item.winner === "field" ? item.right : item.left;
    const tieText = winner.clock !== loser.clock ? " It had the later logical version."
      : winner.actor !== loser.actor ? " Both edits had the same version, so the device ID broke the tie."
      : " Both edits had the same timestamp, so their stored values broke the tie.";
    return element("li", item.title + " · " + fieldLabels[item.field] + ". " + names[item.winner] +
      " kept “" + readableValue(item.field, winner.value) + "” over “" + readableValue(item.field, loser.value) + "”." + tieText);
  }));
}

function render() {
  const pending = sides.reduce((count, side) => count + changesSince(state.shared, state.docs[side]), 0);
  byId("sync").disabled = pending === 0;
  byId("stage").disabled = false;
  const text = pending ? "Saved changes are waiting to sync." : "Both device views share the same checklist.";
  byId("sync-status").textContent = text + (!localSaved ? " This browser could not enable persistent storage." : "");
  for (const view of Object.values(views)) renderBoard(view);
  renderReceipt();
}

function exportFile(side) {
  const file = new Blob([JSON.stringify(state.docs[side])], {type: "application/json"});
  const link = element("a");
  const url = URL.createObjectURL(file);
  link.href = url;
  link.download = "fieldsync-" + side + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

byId("stage").addEventListener("click", () => {
  const id = "sample-" + code();
  update(current => {
    const clock = Math.max(clockOf(current.docs.field), clockOf(current.docs.desk)) + 1;
    const values = {
      title: "Replace stairwell light", location: "Student centre · Stairwell B",
      status: "todo", priority: "normal", notes: "Lamp is flickering.",
    };
    const base = readDocument({
      version: 1, items: {[id]: Object.fromEntries(FIELDS.map(field => [field, {value: values[field], clock, actor: "sample"}]))},
    });
    const docs = {
      field: edit(merge(current.docs.field, base), current.actors.field, id, {status: "done", notes: "New LED fitted and tested on site."}),
      desk: edit(merge(current.docs.desk, base), current.actors.desk, id, {status: "doing", priority: "urgent"}),
    };
    return {...current, shared: merge(current.shared, base), docs};
  }, () => {
    receipt = null;
    for (const side of sides) views[side].selected = id;
    say("The crews disagree on status. The field device also saved a note, and dispatch changed priority.");
  });
});

byId("sync").addEventListener("click", () => {
  let result;
  update(current => {
    result = describeMerge(current.shared, current.docs.field, current.docs.desk);
    return {...current, shared: result.combined, docs: {field: result.combined, desk: result.combined}};
  }, () => {
    receipt = result;
    byId("conflicts").open = result.conflicts.length > 0;
    say("");
  });
});

window.addEventListener("storage", event => {
  if (event.key !== STORAGE_KEY || !event.newValue || !localSaved) return;
  try {
    state = loadLatest();
    receipt = null;
    render();
  } catch (error) {
    say(error.message, true);
  }
});

async function offlineShell() {
  const offlineStatus = byId("offline-status");
  try {
    if (!navigator.serviceWorker) throw new Error("Service worker unavailable.");
    const registration = await navigator.serviceWorker.register("/worker.js", {updateViaCache: "none"});
    const ready = () => { offlineStatus.textContent = "Works offline"; };
    if (registration.active) ready();
    else await navigator.serviceWorker.ready.then(ready);
  } catch {
    offlineStatus.textContent = "Keep this tab open to work offline";
  }
}

async function start() {
  state = freshState();
  try {
    await storageLock(() => {
      state = loadLatest();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    });
  } catch {
    localSaved = false;
    say("Persistent storage is unavailable. Export snapshots before closing this tab.", true);
  }
  for (const side of sides) setupBoard(side);
  render();
  offlineShell();
}

start();
