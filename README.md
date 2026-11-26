# Antigravity Runtime Panel

Standalone `Runtime` button in the Antigravity left sidebar for monitoring and killing live terminals, sidecars, and background tasks.

## Features
- **Terminals** (`ListTerminals`, `CloseTerminal`): view active terminals, PID, working directory, open folder, or force-close leaked terminals.
- **Sidecars** (`GetSidecars`, `ManageSidecar`): inspect status, ports, and last error; restart, enable, or disable sidecars.
- **Tasks** (`ListBackgroundTasks`, `CancelCascadeInvocation`): view active background tasks and stop runaway tasks.
- Theme-adaptive UI; compatible with `antigravity-mod-manager` and all sibling sidebar panels.

## Requirements
- Windows 10/11
- Python 3
- Node.js (`node --check`)

## Install
```powershell
git clone https://github.com/Parfnx/antigravity-runtime-panel.git
cd antigravity-runtime-panel
powershell -ExecutionPolicy Bypass -File .\apply.ps1
```

## Rollback
```powershell
powershell -ExecutionPolicy Bypass -File .\unpatch.ps1
```
