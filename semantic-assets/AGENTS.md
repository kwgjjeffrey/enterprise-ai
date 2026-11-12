# Recruiting metadata supply

- Each YAML is the complete, authoritative asset definition: business semantics, input/output schemas and its invocation declaration. Relative filenames without .yaml define asset paths.
- Do not add a separately authored invocation directory, registry or mapping file. Semantics Service derives its invocation storage and search index from these files.
- Maintain meaningful descriptions and real API/SQL fields. Invocation declares page handlers or HTTP/SQL identifiers; deployment configuration supplies target origins.
- Frontend page contracts are generated from this source. Skill artifacts do not carry catalog copies. Validate the full catalog before activation.
