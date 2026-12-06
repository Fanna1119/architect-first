# Refactor plan

<!-- Written by the refactor phase. Facts come from `af scan` and `af libs check`; don't collect them by hand. -->

## Scan

<!-- Paste the output of `af scan` here, unchanged. -->

## Behavior to preserve

<!-- What the code does today, as flows. Each flow gets an end-to-end test against the CURRENT code before anything moves. -->

| Flow | Test | Passing on the current code |
|---|---|---|

## Findings

### Shorten
<!-- Duplicated blocks → one function in the module that owns it. Large files → split by responsibility. Dead code → delete. -->

### Replace with a library
<!-- Hand-rolled generic code (dates, validation, retries, parsing…) that an established library does. Evidence from `af libs check`. -->

| Code | Library | Evidence | Lines removed |
|---|---|---|---|

### Remove or replace libraries
<!-- Never imported; trivial (a one-liner to inline); deprecated or dead (`af libs check`); two libraries doing the same job. -->

| Package | Problem | Action |
|---|---|---|

### Structure
<!-- Import cycles to break, hidden dependencies to inject, parts with more than one responsibility. -->

## Target module map

<!-- The design: modules, layers, dependsOn. For each module, the existing code it adopts (`path` keeps it where it is). -->

| Module | Layer | Kind | Adopts (existing files) |
|---|---|---|---|

## Migration steps

<!-- In dependency order, lowest layer first. Each step leaves the app working and the flow tests green. One library change per step. -->

- [ ] 1.
