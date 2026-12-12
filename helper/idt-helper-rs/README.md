# idt-helper-rs (Rust Usage & Firewall Helper)

Native Rust port of `helper/IdtUsageHelper` using `windows-rs`. Implements the exact same line-delimited JSON named-pipe protocol (`hello`, `ping`, `set_suppress`, `get_live`, `block`, `unblock`, `quit`), real-time Windows ETW `NetworkTCPIP` per-process byte counting, and Windows Firewall block/unblock rules (`IDT Block <SHA256[..16]>`).

This is the first staged step toward a smaller native footprint without rewriting the Electron app itself. `electron/usage-bridge.js` automatically detects and prefers `idt-helper-rs.exe` when present and falls back to the .NET `IdtUsageHelper.exe` otherwise.

## Build (Windows x64)

```powershell
cd helper\idt-helper-rs
cargo build --release
```

Output binary:

```text
helper\idt-helper-rs\target\release\idt-helper-rs.exe
```

For packaged builds, place `idt-helper-rs.exe` in `resources/helper/idt-helper-rs.exe` (next to or instead of `IdtUsageHelper.exe`).

## Security model

- Restricts the named pipe DACL via SDDL to `LocalSystem` and the launching user SID (never `BUILTIN\Users`).
- Authenticates every JSON request against the random per-install token passed via `--token-file`.
- Validates executable paths before invoking `New-NetFirewallRule` / `Remove-NetFirewallRule`.
