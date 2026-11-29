# MSB3277 im Beta.4-Client

Der dokumentierte Release-Build aus einem Export des RC.1-Quellstands nutzte
.NET SDK `10.0.101`, das Referenzpaket `NETStandard.Library.Ref 2.1.0`
und die installierten Managed-Assemblies von 7 Days to Die 3.4 (b10).
Er endete mit drei `MSB3277` und null Fehlern. Das dabei erzeugte ZIP
stimmt bytegleich mit dem Client-ZIP des Abnahmekandidaten überein.

| Assembly | Von MSBuild bevorzugte Referenz | Weitere angeforderte Version | Beteiligte Spielreferenzen laut Buildprotokoll |
| --- | --- | --- | --- |
| `System.Net.Http` | `4.1.2.0` aus dem .NET-Standard-Referenzpaket | `4.2.0.0` | `Assembly-CSharp.dll`, `BhvrAnalyticsMS.dll` |
| `System.IO.Compression` | `4.1.3.0` aus dem .NET-Standard-Referenzpaket | `4.2.0.0` | `Assembly-CSharp.dll`, `MemoryPack.dll` |
| `System.Runtime` | `4.1.2.0` aus dem .NET-Standard-Referenzpaket | `6.0.0.0` | `System.Runtime.CompilerServices.Unsafe.dll`, `Unity.Burst.Unsafe.dll` |

Die drei Namen sind keine direkten Assembly-Referenzen in der gepackten
Mod-DLL. Der Spielprozess bestimmt die konkrete Laufzeitauflösung. Der
erfolgreiche Build und die außerhalb des Spiels geprüften Mod-Methoden
sagen nichts über die Auflösung im Spielprozess aus. In der früheren
Beta.3-Spielabnahme wurden bei ebenfalls drei `MSB3277` keine zugehörigen
Fehler berichtet. Für RC.1 ist die Auswirkung im gestarteten Spiel **OPEN**.
Bei der Spielabnahme insbesondere auf `FileNotFoundException`,
`FileLoadException`, `TypeLoadException` und `MissingMethodException` achten.
Die Spielreferenzen wurden für diese Abnahme unverändert belassen.
[Beta.3-Abnahme](../0.1.0-beta.3/ACCEPTANCE-REPORT.md) · [RC.1-Spielabnahme](GAME-ACCEPTANCE.md)
