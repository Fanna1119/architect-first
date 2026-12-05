# Research: build vs. library

Policy: see `config.libraryPolicy` in blueprint.json (default: ≥ 500 stars, a release within 12 months, permissive license).

## <capability, e.g. input validation>

Need: <what the scope requires, in one line>
Classification: generic | core (core → build, stop here)

Candidates (`af libs check …`, <date>):
```
<paste the af libs check lines>
```

Decision: <library> | build
Why: <fit, health, adoption, footprint, lock-in; why the others lost>
Enters the architecture as: port + implementation in <module> | direct use in <modules> | framework (app layer)
