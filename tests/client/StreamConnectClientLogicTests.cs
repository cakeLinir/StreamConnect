using System;
using System.Collections.Generic;
using System.IO;
using HKC.StreamConnect.Client;
using Newtonsoft.Json.Linq;

internal static class StreamConnectClientLogicTests
{
    private static int _assertions;

    private static void Main()
    {
        TestLegacyLayoutMigration();
        TestPositionPercentMigration();
        TestVisibleBounds();
        TestResponsiveResolutionLogic();
        TestSettingsMigrationAndPersistence();
        TestPartialSettingsAndResetIsolation();
        TestCorruptSettingsRecovery();
        TestFailedSettingsWritesPreserveData();
        TestConfigMigrationEndToEnd();
        TestFilterRules();
        TestFilteredMessagesDoNotOccupyBuffer();
        TestMessageLifetimeAndCapacity();

        Console.WriteLine(
            "Client logic checks passed: " + _assertions
        );
    }

    private static void TestLegacyLayoutMigration()
    {
        StreamConnectLayoutPercentages migrated =
            StreamConnectClientLogic.MigrateLegacyLayout(
                192,
                108,
                576,
                1920,
                1080
            );

        Equal(10, migrated.X, "legacy X converts to percentage");
        Equal(10, migrated.Y, "legacy Y converts to percentage");
        Equal(30, migrated.Width, "legacy width converts to percentage");

        migrated = StreamConnectClientLogic.MigrateLegacyLayout(
            3000,
            -10,
            1,
            1920,
            1080
        );
        Equal(100, migrated.X, "legacy X is clamped");
        Equal(0, migrated.Y, "legacy Y is clamped");
        Equal(15, migrated.Width, "legacy width respects minimum");

        StreamConnectMigratedSettings settings =
            StreamConnectClientLogic.MigrateLegacySettings(
                192,
                108,
                576,
                30,
                60,
                1920,
                1080
            );
        Equal(20, settings.MaxMessages, "legacy message limit is capped");
        Equal(60, settings.MessageLifetimeSeconds, "valid old lifetime is preserved");

        settings = StreamConnectClientLogic.MigrateLegacySettings(
            20,
            100,
            540,
            8,
            3600,
            1920,
            1080
        );
        Equal(8, settings.MaxMessages, "legacy message count stays within range");
        Equal(120, settings.MessageLifetimeSeconds, "legacy lifetime maps to the nearest supported option");
    }

    private static void TestVisibleBounds()
    {
        StreamConnectHudBounds bounds =
            StreamConnectClientLogic.CalculateHudBounds(
                1920f,
                1080f,
                100,
                100,
                80,
                80
            );

        Equal(1536f, bounds.Width, "HUD width uses screen percentage");
        Equal(864f, bounds.Height, "HUD height uses screen percentage");
        Equal(384f, bounds.X, "right edge remains on-screen");
        Equal(216f, bounds.Y, "bottom edge remains on-screen");
        Equal(1920f, bounds.X + bounds.Width, "HUD right boundary");
        Equal(1080f, bounds.Y + bounds.Height, "HUD bottom boundary");

        int[] positions = { 0, 50, 100 };
        for (int y = 0; y < positions.Length; y++)
        {
            for (int x = 0; x < positions.Length; x++)
            {
                bounds = StreamConnectClientLogic.CalculateHudBounds(
                    1000f,
                    600f,
                    positions[x],
                    positions[y],
                    35,
                    28
                );

                Near(
                    (1000f - bounds.Width) * positions[x] / 100f,
                    bounds.X,
                    0.01f,
                    "horizontal preset position stays within movement range"
                );
                Near(
                    (600f - bounds.Height) * positions[y] / 100f,
                    bounds.Y,
                    0.01f,
                    "vertical preset position stays within movement range"
                );
                True(bounds.X >= 0f && bounds.X + bounds.Width <= 1000f,
                    "HUD remains inside right and left screen edges");
                True(bounds.Y >= 0f && bounds.Y + bounds.Height <= 600f,
                    "HUD remains inside top and bottom screen edges");
            }
        }

        bounds = StreamConnectClientLogic.CalculateHudBounds(
            1280f,
            720f,
            100,
            100,
            35,
            28
        );
        Near(1280f, bounds.X + bounds.Width, 0.01f,
            "right edge remains visible at a second resolution");
        Near(720f, bounds.Y + bounds.Height, 0.01f,
            "bottom edge remains visible at a second resolution");
    }

    private static void TestPositionPercentMigration()
    {
        StreamConnectPositionPercentages migrated =
            StreamConnectClientLogic.MigratePositionPercentages(
                32,
                36,
                35,
                28
            );

        Equal(49, migrated.X,
            "legacy centered X position maps to movement percentage");
        Equal(50, migrated.Y,
            "legacy centered Y position maps to movement percentage");

        migrated = StreamConnectClientLogic.MigratePositionPercentages(
            100,
            100,
            35,
            28
        );
        Equal(100, migrated.X, "legacy right-edge X remains at the edge");
        Equal(100, migrated.Y, "legacy bottom-edge Y remains at the edge");

        float oldX = Math.Min(
            1920f * 50f / 100f,
            1920f - 1920f * 35f / 100f
        );
        float oldY = Math.Min(
            1080f * 50f / 100f,
            1080f - 1080f * 28f / 100f
        );
        migrated = StreamConnectClientLogic.MigratePositionPercentages(
            50,
            50,
            35,
            28
        );
        StreamConnectHudBounds migratedBounds =
            StreamConnectClientLogic.CalculateHudBounds(
                1920f,
                1080f,
                migrated.X,
                migrated.Y,
                35,
                28
            );

        Near(oldX, migratedBounds.X, 1f,
            "position migration preserves the prior horizontal location");
        Near(oldY, migratedBounds.Y, 4f,
            "position migration preserves the prior vertical location");
    }

    private static void TestFilterRules()
    {
        bool filtered = StreamConnectClientLogic.ShouldFilterMessage(
            true,
            new[] { "!" },
            false,
            new[] { "nightbot" },
            new string[0],
            new string[0],
            true,
            "viewer",
            "   !help"
        );
        True(filtered, "command prefixes match at message start");

        filtered = StreamConnectClientLogic.ShouldFilterMessage(
            true,
            new[] { "!" },
            false,
            new[] { "nightbot" },
            new string[0],
            new string[0],
            true,
            "viewer",
            "hello !help"
        );
        True(!filtered, "command prefix does not match mid-message");

        filtered = StreamConnectClientLogic.ShouldFilterMessage(
            false,
            new string[0],
            true,
            new[] { "NightBot" },
            new string[0],
            new string[0],
            true,
            "nightbot",
            "hello"
        );
        True(filtered, "predefined bot filter is case-insensitive");

        filtered = StreamConnectClientLogic.ShouldFilterMessage(
            false,
            new string[0],
            false,
            new[] { "nightbot" },
            new[] { "NIGHTBOT" },
            new string[0],
            true,
            "nightbot",
            "hello"
        );
        True(filtered, "blacklist remains active when bot switch is off");

        filtered = StreamConnectClientLogic.ShouldFilterMessage(
            false,
            new string[0],
            false,
            new string[0],
            new string[0],
            new[] { "bad phrase" },
            true,
            "viewer",
            "A BAD PHRASE!"
        );
        True(filtered, "whole phrase matches without case sensitivity");

        filtered = StreamConnectClientLogic.ShouldFilterMessage(
            false,
            new string[0],
            false,
            new string[0],
            new string[0],
            new[] { "bad" },
            true,
            "viewer",
            "badger"
        );
        True(!filtered, "whole-word mode excludes word fragments");

        filtered = StreamConnectClientLogic.ShouldFilterMessage(
            false,
            new string[0],
            false,
            new string[0],
            new string[0],
            new[] { "bad" },
            false,
            "viewer",
            "badger"
        );
        True(filtered, "substring mode matches word fragments");
    }

    private static void TestSettingsMigrationAndPersistence()
    {
        string directory = CreateTemporaryDirectory();
        try
        {
            var store = new StreamConnectSettingsStore(directory);
            JObject legacy = JObject.Parse(
                "{ 'ConfigVersion': 3, 'HudVisible': false, " +
                "'HudXPercent': 91, 'HudYPercent': 64, " +
                "'HudWidthPercent': 45, 'HudHeightPercent': 30, " +
                "'HudFontSize': 18, 'HudBackgroundOpacity': 52, " +
                "'MaxMessages': 9, 'MessageLifetimeSeconds': 120, " +
                "'UiScalePercent': 125, 'PreviewResolutionMode': 2, " +
                "'PreviewResolutionPresetIndex': 4, " +
                "'PreviewCustomWidth': 2560, 'PreviewCustomHeight': 1080, " +
                "'HideCommands': false, 'CommandPrefixes': ['?', '$'], " +
                "'HideKnownBots': false, 'KnownBotUsers': [], " +
                "'BlockedUsers': ['my-test-user'], 'BlockedTerms': [], " +
                "'MatchWholeWords': false }"
            );

            ClientSettingsDocuments first = store.LoadSettings(legacy);
            Equal(91, first.Hud.HudXPercent,
                "legacy HUD position migrates");
            Equal(2560, first.Hud.PreviewCustomWidth,
                "legacy custom preview dimensions migrate");
            True(!first.Hud.HudVisible,
                "legacy false HUD visibility is preserved");
            True(!first.Filters.HideCommands,
                "disabled command filtering remains disabled");
            True(!first.Filters.HideKnownBots,
                "disabled bot filtering remains disabled");
            True(!first.Filters.MatchWholeWords,
                "partial-word matching choice is preserved");
            Equal(2, first.Filters.CommandPrefixes.Length,
                "custom command prefixes migrate");
            Equal(0, first.Filters.KnownBotUsers.Length,
                "explicit empty bot list is preserved");
            Equal(0, first.Filters.BlockedTerms.Length,
                "explicit empty term list is preserved");
            Equal("my-test-user", first.Filters.BlockedUsers[0],
                "custom blacklist migrates");
            True(first.MigratedHud && first.MigratedFilters,
                "missing settings documents are migrated");
            True(
                File.Exists(Path.Combine(
                    directory,
                    StreamConnectSettingsStore.HudFileName
                )) &&
                File.Exists(Path.Combine(
                    directory,
                    StreamConnectSettingsStore.FilterFileName
                )),
                "migration persists both separate settings files"
            );

            JObject newerLegacy = JObject.Parse(
                "{ 'ConfigVersion': 4, 'HudXPercent': 3, " +
                "'CommandPrefixes': ['!'], 'BlockedUsers': [], " +
                "'BlockedTerms': [] }"
            );
            ClientSettingsDocuments repeated =
                new StreamConnectSettingsStore(directory)
                    .LoadSettings(newerLegacy);
            Equal(91, repeated.Hud.HudXPercent,
                "repeated migration never overwrites valid HUD settings");
            Equal(2, repeated.Filters.CommandPrefixes.Length,
                "repeated migration never overwrites personal filters");
            True(!repeated.MigratedHud && !repeated.MigratedFilters,
                "repeated initialization is not treated as migration");

            repeated.Hud.HudXPercent = 37;
            repeated.Filters.BlockedUsers = new[] { "persisted-user" };
            store.SaveSettings(repeated);
            ClientSettingsDocuments reloaded =
                new StreamConnectSettingsStore(directory)
                    .LoadSettings(newerLegacy);
            Equal(37, reloaded.Hud.HudXPercent,
                "updated HUD settings survive reload");
            Equal("persisted-user", reloaded.Filters.BlockedUsers[0],
                "updated filter settings survive reload");
        }
        finally
        {
            Directory.Delete(directory, true);
        }
    }

    private static void TestPartialSettingsAndResetIsolation()
    {
        string directory = CreateTemporaryDirectory();
        try
        {
            File.WriteAllText(
                Path.Combine(
                    directory,
                    StreamConnectSettingsStore.HudFileName
                ),
                "{ 'SettingsVersion': 1, 'HudXPercent': 73, " +
                "'HudVisible': false }"
            );
            var store = new StreamConnectSettingsStore(directory);
            JObject legacy = JObject.Parse(
                "{ 'HudXPercent': 12, 'HudWidthPercent': 60, " +
                "'HideCommands': false, 'CommandPrefixes': [], " +
                "'BlockedUsers': ['legacy-user'], 'BlockedTerms': [] }"
            );

            ClientSettingsDocuments loaded = store.LoadSettings(legacy);
            Equal(73, loaded.Hud.HudXPercent,
                "valid partial HUD file takes precedence over legacy values");
            Equal(35, loaded.Hud.HudWidthPercent,
                "missing HUD properties receive defaults");
            True(!loaded.Hud.HudVisible,
                "false in a partial HUD file is retained");
            True(!loaded.Filters.HideCommands,
                "missing filter file migrates legacy disabled setting");
            Equal(0, loaded.Filters.CommandPrefixes.Length,
                "partial filter migration preserves explicit empty arrays");
            Equal("legacy-user", loaded.Filters.BlockedUsers[0],
                "partial settings do not discard legacy filter data");

            string filtersBeforeHudReset =
                JObject.FromObject(loaded.Filters).ToString();
            loaded.Hud.HudXPercent = 88;
            loaded.Hud.RestoreDefaults();
            Equal(3, loaded.Hud.HudXPercent,
                "HUD reset changes HUD defaults");
            Equal(
                filtersBeforeHudReset,
                JObject.FromObject(loaded.Filters).ToString(),
                "HUD reset leaves filters unchanged"
            );

            loaded.Hud.HudXPercent = 77;
            loaded.Filters.RestoreDefaults();
            Equal(77, loaded.Hud.HudXPercent,
                "filter reset leaves HUD settings unchanged");
            Equal(1, loaded.Filters.CommandPrefixes.Length,
                "filter reset restores filter defaults");
        }
        finally
        {
            Directory.Delete(directory, true);
        }
    }

    private static void TestCorruptSettingsRecovery()
    {
        string directory = CreateTemporaryDirectory();
        try
        {
            var store = new StreamConnectSettingsStore(directory);
            var original = new HudSettingsDocument
            {
                HudXPercent = 41
            };
            store.SaveHud(original);
            store.SaveHud(new HudSettingsDocument
            {
                HudXPercent = 82
            });

            string hudPath = Path.Combine(
                directory,
                StreamConnectSettingsStore.HudFileName
            );
            File.WriteAllText(hudPath, "{");

            ClientSettingsDocuments recovered =
                store.LoadSettings(new JObject());
            Equal(41, recovered.Hud.HudXPercent,
                "corrupt JSON restores the last valid backup");
            True(
                Directory.GetFiles(
                    directory,
                    StreamConnectSettingsStore.HudFileName + ".corrupt.*"
                ).Length == 1,
                "corrupt source file is preserved for diagnosis"
            );
            Equal(
                41,
                JObject.Parse(File.ReadAllText(hudPath))["HudXPercent"]
                    .Value<int>(),
                "recovered primary file contains validated backup"
            );
        }
        finally
        {
            Directory.Delete(directory, true);
        }
    }

    private static void TestFailedSettingsWritesPreserveData()
    {
        string directory = CreateTemporaryDirectory();
        try
        {
            string blockingFile = Path.Combine(directory, "not-a-directory");
            File.WriteAllText(blockingFile, "preserve");
            var store = new StreamConnectSettingsStore(blockingFile);
            bool failed = false;
            try
            {
                store.SaveHud(new HudSettingsDocument
                {
                    HudXPercent = 64
                });
            }
            catch (IOException)
            {
                failed = true;
            }

            True(failed, "unwritable settings location reports failure");
            Equal(
                "preserve",
                File.ReadAllText(blockingFile),
                "failed write does not destroy existing data"
            );

            string corruptDirectory =
                Path.Combine(directory, "corrupt-without-backup");
            Directory.CreateDirectory(corruptDirectory);
            string corruptPath = Path.Combine(
                corruptDirectory,
                StreamConnectSettingsStore.FilterFileName
            );
            File.WriteAllText(corruptPath, "{");
            bool rejected = false;
            try
            {
                new StreamConnectSettingsStore(corruptDirectory)
                    .LoadSettings(new JObject());
            }
            catch (InvalidDataException)
            {
                rejected = true;
            }

            True(rejected,
                "corrupt settings without a valid backup are rejected");
            Equal("{", File.ReadAllText(corruptPath),
                "corrupt user data is not silently overwritten");
            True(
                !File.Exists(Path.Combine(
                    corruptDirectory,
                    StreamConnectSettingsStore.HudFileName
                )),
                "failed settings load does not partially initialize files"
            );
        }
        finally
        {
            Directory.Delete(directory, true);
        }
    }

    private static void TestConfigMigrationEndToEnd()
    {
        string directory = CreateTemporaryDirectory();
        string precedenceRoot = null;
        try
        {
            UnityEngine.Application.persistentDataPath = directory;
            string settingsDirectory = Path.Combine(
                directory,
                "HKC_StreamConnect"
            );
            Directory.CreateDirectory(settingsDirectory);
            string configPath = Path.Combine(
                settingsDirectory,
                "config.json"
            );
            File.WriteAllText(
                configPath,
                "{ 'ConfigVersion': 3, " +
                "'GatewayUrl': 'ws://127.0.0.1:3002', " +
                "'DeviceAuthBaseUrl': 'http://127.0.0.1:3007/', " +
                "'ChannelId': '12345', " +
                "'SelectedChannelIds': ['12345', '67890'], " +
                "'HudVisible': false, 'HudXPercent': 91, " +
                "'HudYPercent': 64, 'HudWidthPercent': 45, " +
                "'HudHeightPercent': 33, 'UiScalePercent': 135, " +
                "'PreviewResolutionMode': 2, " +
                "'PreviewCustomWidth': 2560, " +
                "'PreviewCustomHeight': 1080, 'HudFontSize': 18, " +
                "'HudBackgroundOpacity': 52, 'MaxMessages': 9, " +
                "'MessageLifetimeSeconds': 60, " +
                "'ResetTimerOnNewMessage': true, " +
                "'HudWordWrap': false, 'ColoredUsernames': false, " +
                "'ShowChannelNames': false, 'HideCommands': false, " +
                "'CommandPrefixes': ['?', '$'], " +
                "'HideKnownBots': false, 'KnownBotUsers': [], " +
                "'BlockedUsers': ['personal-user'], " +
                "'BlockedTerms': ['personal phrase'], " +
                "'MatchWholeWords': false }"
            );

            StreamConnectConfig config = StreamConnectConfig.Load();
            Equal(4, config.ConfigVersion,
                "legacy config advances to version 4");
            Equal("ws://127.0.0.1:3002", config.GatewayUrl,
                "gateway URL survives legacy migration");
            Equal("http://127.0.0.1:3007/", config.DeviceAuthBaseUrl,
                "device-auth URL survives legacy migration");
            Equal(2, config.SelectedChannelIds.Length,
                "channel selection survives legacy migration");
            True(!config.HudVisible && config.HudXPercent == 91,
                "HUD values survive config-level migration");
            True(config.PreviewCustomWidth == 2560 &&
                 config.PreviewCustomHeight == 1080,
                "custom preview resolution survives config migration");
            True(!config.HideCommands && !config.HideKnownBots &&
                 !config.MatchWholeWords,
                "disabled filters survive config-level migration");
            Equal("personal-user", config.BlockedUsers[0],
                "custom user filter survives config-level migration");
            Equal("personal phrase", config.BlockedTerms[0],
                "custom phrase filter survives config-level migration");

            JObject general = JObject.Parse(File.ReadAllText(configPath));
            Equal(5, general.Count,
                "version 4 general config contains only general settings");
            True(general.Property("HudXPercent") == null &&
                 general.Property("BlockedTerms") == null,
                "HUD and filters are excluded from general config");

            StreamConnectConfig reloaded = StreamConnectConfig.Load();
            Equal(91, reloaded.HudXPercent,
                "migrated HUD values survive a subsequent initialization");
            Equal("personal-user", reloaded.BlockedUsers[0],
                "migrated filters survive a subsequent initialization");

            precedenceRoot = CreateTemporaryDirectory();
            UnityEngine.Application.persistentDataPath = precedenceRoot;
            string precedenceDirectory = Path.Combine(
                UnityEngine.Application.persistentDataPath,
                "HKC_StreamConnect"
            );
            Directory.CreateDirectory(precedenceDirectory);
            File.WriteAllText(
                Path.Combine(precedenceDirectory, "config.json"),
                "{ 'ConfigVersion': 3, " +
                "'GatewayUrl': 'ws://127.0.0.1:3002', " +
                "'HudXPercent': 12, 'BlockedUsers': ['legacy-user'] }"
            );
            File.WriteAllText(
                Path.Combine(
                    precedenceDirectory,
                    StreamConnectSettingsStore.HudFileName
                ),
                "{ 'SettingsVersion': 1, 'HudXPercent': 72 }"
            );

            StreamConnectConfig precedence = StreamConnectConfig.Load();
            Equal(72, precedence.HudXPercent,
                "existing HUD document wins over legacy values");
            Equal("legacy-user", precedence.BlockedUsers[0],
                "missing filter document still migrates legacy filters");
        }
        finally
        {
            UnityEngine.Application.persistentDataPath = null;
            Directory.Delete(directory, true);
            if (precedenceRoot != null)
                Directory.Delete(precedenceRoot, true);
        }
    }

    private static string CreateTemporaryDirectory()
    {
        string directory = Path.Combine(
            Path.GetTempPath(),
            "HKC-StreamConnect-SettingsTests-" +
            Guid.NewGuid().ToString("N")
        );
        Directory.CreateDirectory(directory);
        return directory;
    }

    private static void TestResponsiveResolutionLogic()
    {
        StreamConnectResolution[] resolutions =
        {
            new StreamConnectResolution(1280, 720),
            new StreamConnectResolution(1366, 768),
            new StreamConnectResolution(1920, 1080),
            new StreamConnectResolution(1920, 1200),
            new StreamConnectResolution(2560, 1080),
            new StreamConnectResolution(2560, 1440),
            new StreamConnectResolution(3440, 1440),
            new StreamConnectResolution(3840, 2160),
            new StreamConnectResolution(5120, 1440),
            new StreamConnectResolution(1024, 768),
            new StreamConnectResolution(1600, 900),
            new StreamConnectResolution(2560, 1600),
            new StreamConnectResolution(3000, 2000),
            new StreamConnectResolution(3840, 1600),
            new StreamConnectResolution(1080, 1920),
            new StreamConnectResolution(7680, 4320)
        };

        foreach (StreamConnectResolution resolution in resolutions)
        {
            True(
                StreamConnectClientLogic.IsValidPreviewResolution(
                    resolution.Width,
                    resolution.Height
                ),
                "supported and unusual preview dimensions validate"
            );

            for (int percent = 0; percent <= 100; percent++)
            {
                StreamConnectHudBounds horizontal =
                    StreamConnectClientLogic.CalculateHudBounds(
                        resolution.Width,
                        resolution.Height,
                        percent,
                        50,
                        35,
                        28
                    );
                Near(
                    (resolution.Width - horizontal.Width) * percent / 100f,
                    horizontal.X,
                    0.01f,
                    "each horizontal percentage maps without skipping"
                );
                True(
                    horizontal.X >= 0f &&
                    horizontal.X + horizontal.Width <= resolution.Width,
                    "horizontal HUD position remains in bounds"
                );

                StreamConnectHudBounds vertical =
                    StreamConnectClientLogic.CalculateHudBounds(
                        resolution.Width,
                        resolution.Height,
                        50,
                        percent,
                        35,
                        28
                    );
                Near(
                    (resolution.Height - vertical.Height) * percent / 100f,
                    vertical.Y,
                    0.01f,
                    "each vertical percentage maps without skipping"
                );
                True(
                    vertical.Y >= 0f &&
                    vertical.Y + vertical.Height <= resolution.Height,
                    "vertical HUD position remains in bounds"
                );
            }

            int[] anchors = { 0, 50, 100 };
            foreach (int x in anchors)
            {
                foreach (int y in anchors)
                {
                    StreamConnectHudBounds preset =
                        StreamConnectClientLogic.CalculateHudBounds(
                            resolution.Width,
                            resolution.Height,
                            x,
                            y,
                            35,
                            28
                        );
                    Near(
                        (resolution.Width - preset.Width) * x / 100f,
                        preset.X,
                        0.01f,
                        "nine-position preset keeps relative horizontal anchor"
                    );
                    Near(
                        (resolution.Height - preset.Height) * y / 100f,
                        preset.Y,
                        0.01f,
                        "nine-position preset keeps relative vertical anchor"
                    );
                }
            }

            StreamConnectHudBounds maximumSize =
                StreamConnectClientLogic.CalculateHudBounds(
                    resolution.Width,
                    resolution.Height,
                    100,
                    100,
                    80,
                    80
                );
            Near(
                resolution.Width,
                maximumSize.X + maximumSize.Width,
                0.01f,
                "maximum HUD width reaches but does not exceed right edge"
            );
            Near(
                resolution.Height,
                maximumSize.Y + maximumSize.Height,
                0.01f,
                "maximum HUD height reaches but does not exceed bottom edge"
            );
        }

        for (int position = 0; position <= 100; position++)
        {
            string value = position.ToString();
            int parsed;
            True(
                StreamConnectClientLogic.TryParseBoundedInteger(
                    value,
                    0,
                    100,
                    1,
                    out parsed
                ),
                "every whole-number position can be entered"
            );
            Equal(position, parsed, "position input keeps exact integer value");
        }

        True(
            StreamConnectClientLogic.IsValidUiScalePercent(75) &&
            StreamConnectClientLogic.IsValidUiScalePercent(100) &&
            StreamConnectClientLogic.IsValidUiScalePercent(200),
            "UI scale accepts minimum, default and maximum"
        );
        True(
            !StreamConnectClientLogic.IsValidUiScalePercent(74) &&
            !StreamConnectClientLogic.IsValidUiScalePercent(76) &&
            !StreamConnectClientLogic.IsValidUiScalePercent(201),
            "UI scale rejects out-of-range and non-step values"
        );

        int scaledValue;
        True(
            StreamConnectClientLogic.TryParseBoundedInteger(
                "150",
                75,
                200,
                5,
                out scaledValue
            ),
            "UI scale accepts valid 5-percent increments"
        );
        Equal(150, scaledValue, "UI scale value is preserved");
        True(
            !StreamConnectClientLogic.TryParseBoundedInteger(
                "151",
                75,
                200,
                5,
                out scaledValue
            ),
            "UI scale rejects non-step values"
        );

        string[] invalidIntegers =
        {
            "",
            "-1",
            "101",
            "2147483648",
            "not-a-number"
        };
        foreach (string invalid in invalidIntegers)
        {
            True(
                !StreamConnectClientLogic.TryParseBoundedInteger(
                    invalid,
                    0,
                    100,
                    1,
                    out scaledValue
                ),
                "invalid and overflowing numeric input is rejected"
            );
        }

        True(
            StreamConnectClientLogic.IsValidPreviewResolution(16384, 1),
            "custom preview allows unusual aspect ratios"
        );
        True(
            !StreamConnectClientLogic.IsValidPreviewResolution(0, 768) &&
            !StreamConnectClientLogic.IsValidPreviewResolution(-1, 768) &&
            !StreamConnectClientLogic.IsValidPreviewResolution(16385, 768) &&
            !StreamConnectClientLogic.IsValidPreviewResolution(768, 16385),
            "custom preview rejects invalid and excessive dimensions"
        );
        Equal(
            "4:3",
            StreamConnectClientLogic.FormatAspectRatio(1024, 768),
            "custom preview aspect ratio is reduced"
        );
        Equal(
            "9:16",
            StreamConnectClientLogic.FormatAspectRatio(1080, 1920),
            "portrait aspect ratio is supported"
        );

        StreamConnectHudBounds canvas =
            StreamConnectClientLogic.FitPreviewCanvas(
                10f,
                20f,
                300f,
                160f,
                1080,
                1920
            );
        True(
            canvas.Width <= 300f && canvas.Height <= 160f,
            "portrait preview is fitted without oversized render surfaces"
        );
        Near(
            160f,
            canvas.Height,
            0.01f,
            "portrait preview uses available height"
        );

        int[] uiScales = { 75, 100, 200 };
        int[,] windowSizes =
        {
            { 320, 240 },
            { 1280, 720 },
            { 3440, 1440 },
            { 7680, 4320 }
        };
        for (int size = 0; size < windowSizes.GetLength(0); size++)
        {
            for (int scale = 0; scale < uiScales.Length; scale++)
            {
                int screenWidth = windowSizes[size, 0];
                int screenHeight = windowSizes[size, 1];
                StreamConnectUiLayout layout =
                    StreamConnectClientLogic.CalculateSettingsWindowLayout(
                        screenWidth,
                        screenHeight,
                        uiScales[scale]
                    );
                True(
                    layout.Scale > 0f &&
                    layout.X >= 0f &&
                    layout.Y >= 0f,
                    "responsive settings layout has positive scale and origin"
                );
                True(
                    (layout.X + layout.Width) * layout.Scale <=
                        screenWidth + 0.01f &&
                    (layout.Y + layout.Height) * layout.Scale <=
                        screenHeight + 0.01f,
                    "settings window fits available screen bounds"
                );
            }
        }

        StreamConnectUiLayout compact =
            StreamConnectClientLogic.CalculateSettingsWindowLayout(
                320,
                240,
                200
            );
        True(compact.Scale < 2f, "UI scale is capped on compact windows");

        StreamConnectHudBounds actualHud =
            StreamConnectClientLogic.CalculateHudBounds(
                1920f,
                1080f,
                100,
                100,
                35,
                28
            );
        Near(
            1920f,
            actualHud.X + actualHud.Width,
            0.01f,
            "preview resolution cannot change actual-screen HUD bounds"
        );
    }

    private static void TestFilteredMessagesDoNotOccupyBuffer()
    {
        var messages = new List<StreamConnectChatMessage>();

        bool added = StreamConnectClientLogic.TryAddVisibleMessage(
            messages,
            Message("allowed"),
            2,
            30,
            false,
            1f,
            true,
            new[] { "!" },
            false,
            new string[0],
            new string[0],
            new string[0],
            true
        );
        True(added, "normal message enters visible buffer");

        added = StreamConnectClientLogic.TryAddVisibleMessage(
            messages,
            Message("!command"),
            2,
            30,
            false,
            2f,
            true,
            new[] { "!" },
            false,
            new string[0],
            new string[0],
            new string[0],
            true
        );
        True(!added, "filtered message rejected before visible buffer");
        Equal(1, messages.Count, "filtered message consumes no buffer slot");

        StreamConnectClientLogic.TryAddVisibleMessage(
            messages,
            Message("second"),
            2,
            30,
            false,
            3f,
            true,
            new[] { "!" },
            false,
            new string[0],
            new string[0],
            new string[0],
            true
        );
        Equal(2, messages.Count, "visible buffer capacity retained");
        Equal("allowed", messages[0].Text, "filtered message did not evict prior content");
    }

    private static void TestMessageLifetimeAndCapacity()
    {
        var messages = new List<StreamConnectChatMessage>();
        StreamConnectClientLogic.AddVisibleMessage(
            messages, Message("first"), 1, 0, false, 1f
        );
        StreamConnectClientLogic.AddVisibleMessage(
            messages, Message("second"), 1, 0, false, 2f
        );

        Equal(1, messages.Count, "capacity is bounded");
        Equal("second", messages[0].Text, "oldest overflow is discarded");

        StreamConnectClientLogic.RemoveExpiredMessages(
            messages, 0, 1000f
        );
        Equal(1, messages.Count, "zero lifetime remains permanent");

        StreamConnectClientLogic.RemoveExpiredMessages(
            messages, 10, 12f
        );
        Equal(0, messages.Count, "timed messages expire at lifetime boundary");
    }

    private static StreamConnectChatMessage Message(string text)
    {
        return new StreamConnectChatMessage
        {
            ChannelName = string.Empty,
            UserLogin = "viewer",
            UserDisplayName = "Viewer",
            Text = text
        };
    }

    private static void True(bool condition, string description)
    {
        _assertions++;
        if (!condition)
            throw new InvalidOperationException(description);
    }

    private static void Equal<T>(T expected, T actual, string description)
    {
        _assertions++;
        if (!EqualityComparer<T>.Default.Equals(expected, actual))
        {
            throw new InvalidOperationException(
                description + ": expected " + expected +
                ", got " + actual
            );
        }
    }

    private static void Near(
        float expected,
        float actual,
        float tolerance,
        string description)
    {
        _assertions++;
        if (Math.Abs(expected - actual) > tolerance)
        {
            throw new InvalidOperationException(
                description + ": expected " + expected +
                " +/- " + tolerance + ", got " + actual
            );
        }
    }
}
