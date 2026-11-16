# Portable page runtime

- contracts/ owns the pure page schema, publication, accept/provide and routing implementation shared with ATS and the user builder SDK. Frontend re-exports are compatibility entry points, not separate implementations.
- runner/ is a standalone MF host. Do not import the ATS shell, chat UI, or .trial/. Use the existing authenticated API and daemon page messages.
- Build the runner independently. Published user files never enter the ATS release archive.
