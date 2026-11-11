# Semantics

Explore data assets when the user's request does not yet identify a suitable page or asset. Search narrows the candidates; view explains the selected asset's views, writable parameters and returned state.

```sh
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/semantics/search_semantics_assets.py" 'Talent'
"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/semantics/view_semantics_asset.py" root/ats/talent
```

Both commands are read-only and return JSON. An unknown asset exits with an error. When the target asset is already identified, proceed directly to its action with that explicit asset path.
