# HKC StreamConnect – Phase 3.1 (Bootstrap)

This package is **not yet a Twitch HUD**. It compiles a 7DTD IModApi entry point against the assemblies installed on your PC and produces a mod folder.

Extract the ZIP to a separate directory, for example `C:\Users\hunde\Documents\GitHub\StreamConnect\bootstrap-phase3.1`. **Keep `StreamConnect.Client/` and `scripts/` together inside that directory.** The script expects this layout and does not modify the existing client placeholder.

Open PowerShell in the extracted directory. The resulting mod files are created under `dist/HKC_StreamConnect/`.
Standalone build:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-client.ps1
```

Standalone build and installation (game must be closed):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-client.ps1 -Install
```

Installation will abort rather than overwrite an existing `Mods/HKC_StreamConnect` folder.

Expected log text: `[HKC StreamConnect] Phase 3.1 Mod-Bootstrap initialized successfully.`

This script deliberately uses the SDK's Roslyn compiler directly and references the game's own Mono assemblies. It does not install a .NET 10 runtime into the game.
