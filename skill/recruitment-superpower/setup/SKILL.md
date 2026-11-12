# Setup

Install or manage Recruitment Superpower and its Rust runtime from the signed HTTPS release channel. Python 3.9+, curl, OpenSSL are the local prerequisites. Chat additionally requires the user’s installed and signed-in Codex CLI.

In a normal terminal, run `sh "$HOME/.agents/skills/recruitment-superpower/setup.sh"`. It checks the installation, opens the recruiting application and starts the runtime. Repeating it reuses a healthy matching runtime. A conflicting port is reported with the owning process when available.

Use `"${RECRUITMENT_PYTHON:-python3}" "$HOME/.agents/skills/recruitment-superpower/setup/scripts/manage_skill_installation.py" check` to check installed component versions and available updates. Use `upgrade` to download and activate newer components. Use `rollback` to activate the prior installation. These operations preserve runtime data and configuration. After an update or rollback, run start or restart to load the selected components. start reuses an exact matching daemon and automatically restarts its own older components or prior origin/port configuration.

Use `start`, `status`, `stop` or `restart` for the runtime lifecycle. `start --no-open` starts in the background without opening another browser tab. `start --foreground` keeps the process attached for diagnosis. Search, view and action scripts automatically install or start a missing runtime before execution. The first authenticated request opens the application connection page; sign in and connect there. A live runtime is stopped only when its process identity matches the saved discovery record.

Each command prints the installed Skill and runtime versions. Download, validation or activation failure preserves the current installation and reports an error.
