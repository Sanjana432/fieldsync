# FieldSync

FieldSync is an offline maintenance checklist for campus facilities crews. Work orders can be edited on a field device or at the dispatch desk. Each copy retains its own changes until the team syncs the devices or exchanges snapshot files.

## Run the demo

Requires Python 3.11+ for the local server. Run from this folder.

```console
python -m fieldsync serve
```

Open [FieldSync](http://127.0.0.1:8152/). Both views start with the same sample work orders. The app saves edits to this browser and installs an offline cache the first time it loads.

1. Select **Stage an offline conflict**. The demo adds a stairwell-light task. The field device marks it done and adds a repair note. The dispatch desk marks it in progress and raises the priority.
2. Select **Sync devices**. Both checklists now show **Done**, **Urgent**, and the field crew’s repair note. The receipt explains why the status from one device won and shows both competing values.
3. Edit a task in either view and select **Save to device**. Refresh to see the saved edit. Once the header says **Works offline**, stop the local server and refresh to try the cached app in the same browser and origin.
4. For two physical devices, open FieldSync in each browser first. Export a JSON snapshot from the sender and import it into either device view on the receiver. Exchange snapshots in both directions when both sides have changes. Share work-order files only with the intended recipients.

## How the merge works

Each field is a separate last-writer-wins register stamped with a logical version and device ID. A save advances the replica’s version above the highest version it knows. A merge picks the highest stamp for each field. Equal versions break ties by device ID in code-unit order. An imported duplicate version and device ID with different values breaks the remaining tie by value.

Merge is commutative, associative, and idempotent within the checklist limit. The same snapshots converge regardless of merge order or repeated imports. Separate-field edits survive. When two users edit the same field, one value wins. The local receipt can report competing edits since the previous device sync. It does not store a permanent edit history or infer that an imported version was written at a particular wall-clock time.

An archive is a normal status, so it can be changed later and its work order remains present. Each checklist allows 160 tasks and snapshot import accepts files up to 512 KiB. If a merge would exceed the task limit it rejects the entire operation. Work orders stay in browser storage until the browser clears that site's data. Export a snapshot for backup. The app uses manual snapshot transfer for separate browsers. It does not include a hosted sync service or user accounts.

## Replay or test

The same merge engine can combine snapshot exports from the command line with Node.js 22.

```console
node scripts/merge.mjs field.json desk.json > combined.json
node --test
```

The tests cover order independence, idempotent delivery, ties, separate-field edits, invalid snapshots, version advancement, and bounded imports. A follow-up study could replay facilities edits and compare field-level merge with work-order-level overwrite on how many independent changes each approach retains.

[Engineering walkthrough](ENGINEERING.md) covers a reproducible comparison, the expected evidence, and the model boundary.
