# kotlin: an example user adapter (Android/JVM, Gradle)

Contracts as interfaces and data classes, constructor-style DI, JUnit 4 tests in `src/test`. To use it:

```sh
mkdir -p ~/.architect-first/languages && cp -R examples/languages/kotlin ~/.architect-first/languages/
```

Then run `af init` in an Android project: Gradle files are detected, and the package comes from `namespace` in `app/build.gradle(.kts)`.

Generated per module: `Contract.kt`, `Impl.kt`, `Module.kt` under `src/main`; `ContractTest.kt` and `Fakes.kt` under `src/test`. Pending tests are `@Ignore("todo")`. Typecheck: `./gradlew :app:compileDebugUnitTestKotlin`.

Limits: one Gradle module with flat packages (no custom `path`). Compose screens aren't generated; keep UI at the app edge. Which Maven library an import belongs to is inferred from the names.

## Signature syntax

Write signatures, definitions and payloads in Kotlin. The full worked example is [`example.json`](./example.json).

| Field | Kotlin form | Generates |
|---|---|---|
| `signature` | `"(id: TaskId): Task?"`; no return type means `Unit`; prefix `"suspend "` for coroutines; no default values | an interface member, or a top-level `fun` for libraries |
| type `definition` | `"data class(val title: String)"`, `"value class(val value: String)"`, `"enum class { OPEN, DONE }"`, `"sealed interface { … }"`, or any type | that declaration, or a `typealias` |
| `errors[]` | name only | an `Exception` subclass |
| event `payload` | `"(val task: Task)"`, a type (one `value` property) or `""` | a `sealed interface <X>Events` with `eventName` |

`createX(deps: XDeps): XApi` is the factory; tests use `createX(fakeXDeps())` and `fakeClock().apply { onNow = { t } }`. `uses` is enforced by the fakes. `libraries[].name` is the Maven coordinate (`group:artifact`). `config.srcRoot` ends in the base package (`app/src/main/kotlin/com/example/app`); tests and fakes mirror it under `src/test`.
