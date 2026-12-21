# PowerShell and Windows automation

> Read when: any `.ps1`/`.psm1` work, Windows scheduled jobs, or scripts that must run on the owner's Windows machine. Verified: 2026-12-21 (PowerShell support lifecycle page).

## Which PowerShell
| | Windows PowerShell 5.1 | PowerShell 7.6 LTS |
|---|---|---|
| Executable | `powershell.exe` (built into Windows) | `pwsh` / `pwsh.exe` (separate install; Linux/macOS too) |
| Runtime | .NET Framework 4.x | .NET 10 (7.6 GA 2026-03-18, LTS) |
| Default file encoding (read/write) | ANSI code page for BOM-less scripts; `Out-File`/`>` write UTF-16LE | UTF-8 without BOM |
| `&&` / `||` pipeline chains | no | yes |
| Ternary `a ? b : c`, `??`, `??=` | no | yes |
| `ForEach-Object -Parallel` | no | yes |
| Native command errors as PowerShell errors | no | `$PSNativeCommandUseErrorActionPreference` (7.4+) |
Support (lifecycle page, 2026-12-21): 7.6 LTS (current 7.6.6) is the only supported 7.x line until 2028-11-14; 7.4 LTS and 7.5 ended on 2026-11-10; 7.7 is preview on .NET 11. Default target: `#Requires -Version 7.6` at the top (7.4 still runs most scripts, but nobody patches it). Write for 5.1 only when a Windows-only module forces it, and then test under 5.1.
Install/upgrade: `winget install --id Microsoft.PowerShell` (user action on their machine; never assume it is installed).

## Script skeleton
```powershell
#Requires -Version 7.6
[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory)][ValidateScript({ Test-Path $_ -PathType Container })][string]$Source,
  [string]$Dest = (Join-Path $HOME 'backup')
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
try {
  if ($PSCmdlet.ShouldProcess($Dest, "Copy from $Source")) {
    Copy-Item -LiteralPath $Source -Destination $Dest -Recurse -Force
  }
} catch { Write-Error $_; exit 1 }
```
- `SupportsShouldProcess` gives `-WhatIf` and `-Confirm` for free; wrap every mutating call in `ShouldProcess`.
- `Set-StrictMode -Version Latest` turns uninitialised variables and bad property access into errors.
- `$ErrorActionPreference = 'Stop'` makes non-terminating cmdlet errors catchable; without it `try/catch` misses most failures.
- Exit codes: `exit N` from scripts; check native tools with `$LASTEXITCODE` when not using the preference above.

## Traps
- Output pipeline pollution: every uncaptured expression value is returned from a function. Silence with `$null = ...` or `[void]`; `Write-Host` is display only, use `Write-Output` for data, `Write-Verbose`/`Write-Information` for logs.
- `-Path` treats `[` `]` `*` as wildcards: use `-LiteralPath` for real file names.
- Comparison is case-insensitive by default (`-eq`, `-like`, `-match`); use `-ceq`/`-cmatch` when case matters. `-contains` is collection membership, not substring.
- Arrays of one item unroll: wrap with `@(...)` before `.Count`.
- `$null` on the left: `if ($null -eq $x)`, because `$x -eq $null` filters arrays.
- Calling native exes: arguments with quotes or empty strings changed behaviour in 7.3 (`$PSNativeCommandArgumentPassing`); pass arguments as an array and test the exact command line (`--% ` stop-parsing only as last resort).
- `Invoke-WebRequest` in 5.1 uses the IE engine unless `-UseBasicParsing`; in 7 it is plain .NET. Prefer `Invoke-RestMethod` for JSON APIs, always with `-TimeoutSec`.
- `ConvertTo-Json` default depth is 2: nested objects become type names. Pass `-Depth 10`.
- Paths: build with `Join-Path`/`[IO.Path]::Combine`; `$PSScriptRoot` for files next to the script; `$HOME` not `C:\Users\name`. OneDrive-redirected Desktop/Documents folders differ from the defaults.
- Long paths over 260 chars may fail on older APIs or unless long-path support is enabled; keep work dirs short (e.g. `C:\w\proj`).
- Environment changes made by installers do not reach an already-open session: open a new terminal or re-read `$env:Path` from the registry.
- Execution policy is a safety feature chosen by the user or organization: suggest `-ExecutionPolicy Bypass -File x.ps1` for one run, or `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` as the user's decision; never change machine policy silently. Files downloaded from the internet carry a mark-of-the-web; `Unblock-File` after the user reviewed them.

## Encoding and Arabic text
- Save `.ps1` as UTF-8 with BOM when 5.1 may run it; 7.x reads UTF-8 either way.
- Console output: `[Console]::OutputEncoding = [Text.UTF8Encoding]::new()` for UTF-8 from native tools; Windows Terminal renders Arabic far better than the legacy console host, though right-to-left shaping in terminals is still imperfect, so verify Arabic output in a file or UI, not by eye in the console.
- Writing files: 7.x `Set-Content`/`Out-File` default to UTF-8 (no BOM); state `-Encoding utf8BOM` when Excel or old tools must read Arabic CSV correctly.
- CSV for Excel in Arabic locales: UTF-8 with BOM; delimiter may need to be `;` where the list separator is `;`.

## Modules, testing, linting
- Pin module versions: `Install-PSResource Name -Version x.y.z -Scope CurrentUser` (PSResourceGet) or `Install-Module -RequiredVersion`; record them in a `requirements.psd1` or README.
- Lint: `Invoke-ScriptAnalyzer -Path . -Recurse -Severity Warning,Error` (rules like `PSAvoidUsingInvokeExpression`, `PSUseShouldProcessForStateChangingFunctions`). Suppress only with `[Diagnostics.CodeAnalysis.SuppressMessageAttribute()]` plus a justification.
- Tests: Pester 5 (`Describe`/`It`/`Should`, `Mock` for cmdlets like `Invoke-RestMethod`); run `Invoke-Pester -CI` to get a non-zero exit on failure and a test result file.
- Linux CI can run most of it: `pwsh` exists on Ubuntu runners; Windows-only cmdlets (registry, scheduled tasks, services) need a `windows-latest` job or are `NOT_RUN(unavailable)` in a Linux sandbox.

## Scheduling on Windows
```powershell
$action  = New-ScheduledTaskAction -Execute 'pwsh.exe' `
  -Argument '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "C:\jobs\backup.ps1"'
$trigger = New-ScheduledTaskTrigger -Daily -At 2:30am
$set     = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'Backup' -Action $action -Trigger $trigger -Settings $set
```
- Registering tasks changes the user's machine: give the command and let the user run it; mention it needs an elevated shell for tasks that run as SYSTEM or "whether user is logged on".
- Log to a file (`Start-Transcript` or explicit `Add-Content`) because scheduled runs have no visible console; rotate logs.
- Scheduled tasks run with a different working directory (often `System32`): use absolute paths and `$PSScriptRoot`.
- Network drives mapped in the user's session do not exist for the task: use UNC paths.

## Remote and admin work
- Prefer `Invoke-Command`/PowerShell remoting or SSH (`pwsh` over SSH works cross-platform) with least-privilege accounts.
- Credentials: `Get-Credential` interactively or SecretManagement vaults; never plain-text passwords in scripts or `ConvertTo-SecureString -AsPlainText` with a literal.
- Changing services, firewall, registry, Defender exclusions or execution policy: always behind `-WhatIf` and the user's confirmation.

## Sources
- Announcing PowerShell 7.6 (Microsoft, 2026-03-18): https://devblogs.microsoft.com/powershell/announcing-powershell-7-6/
- PowerShell support lifecycle: https://learn.microsoft.com/en-us/powershell/scripting/install/powershell-support-lifecycle
- About preference variables (`$PSNativeCommandUseErrorActionPreference`, `$ErrorActionPreference`): https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_preference_variables
- PSScriptAnalyzer: https://learn.microsoft.com/en-us/powershell/utility-modules/psscriptanalyzer/overview
- Pester docs: https://pester.dev/docs/quick-start
