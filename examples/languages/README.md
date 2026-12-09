# Example language adapters

Adapters that don't ship with the skill, kept here as working examples of **user and project adapters**. The tests load this folder as `~/.architect-first`, so they stay tested.

| Adapter | What it shows |
|---|---|
| [`kotlin`](./kotlin/) | a complete adapter for another language (Android/JVM) |
| [`typescript-feature`](./typescript-feature/adapter.ts) | a framework variant: the built-in `typescript` adapter with a feature-app layout (`service.ts` impl, `__tests__/`, `index.ts` left to the framework) |

To use one, copy its folder to `~/.architect-first/languages/` (every project on this machine) or to a project's `.architect/languages/` (that project, shared through git):

```sh
cp -R examples/languages/typescript-feature ~/.architect-first/languages/
```

`af languages` then lists it. Adapters import helpers from `"architect-first"`, which `af` provides at runtime, so they work wherever they're copied.
