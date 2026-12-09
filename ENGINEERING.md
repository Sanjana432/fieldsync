# Engineering walkthrough

## Reproduce the comparison

Use the [README setup](README.md) to start the bundled demo and run the checks.

Change a maintenance work order from two disconnected views, reconnect, and inspect the conflict after synchronization.

## Verify the result

Persist unsent work locally, show the conflicting version, then replay the chosen resolution. Refresh the client to confirm the resolved state is durable.

## Explain the tradeoff

A whole-record version makes conflicting edits explicit. Field-level or sequence merging can preserve more concurrent edits and introduces different conflict semantics.
