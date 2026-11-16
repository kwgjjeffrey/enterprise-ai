# User MF pages

- Upload, activation and rollback run with the verified user identity. Never install user builds as part of an ATS developer release.
- Keep immutable build files outside service release directories. Verify every declared byte/hash and MF manifest before activation. Recovery repeats registration, not upload or business writes.
- Page schema is the source for execution and published semantics. Keep MF's generated manifest; do not introduce a second authored artifact manifest.
- Runner and ATS share page contracts and browser invocation messages. Independent pages must not import the ATS application shell.
