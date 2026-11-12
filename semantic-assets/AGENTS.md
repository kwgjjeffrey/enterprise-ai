# Recruiting asset supply

- metadata/ and invocations/ are paired roots. Relative filenames without .yaml define asset paths; no fixed root/ namespace and no runtime IDs inside metadata.
- Maintain meaningful descriptions and real API/SQL field names. JSON Schema is the input contract. Bindings explicitly describe page handlers or HTTP/SQL destinations.
- The frontend page parameter contracts are generated from these files. Skill artifacts must not carry stale copies of this catalog.
- Publish metadata and bindings together. Validate the full catalog before activation.
