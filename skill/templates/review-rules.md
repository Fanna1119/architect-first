# Review rules

<!--
Project-specific rules for `af review`. Every line here is printed in the review brief and checked
through the matching lens. Keep each rule short and checkable; delete the examples you don't want.
-->

- Every public API change has a decision entry in decisions.md.
- No `any` / `unwrap()` in production code; handle the error or document why it can't happen.
- Database access only through the repository ports, never from features.
- User-facing strings go through the i18n helper.
- Ignore: generated files, migrations under db/migrations/.
