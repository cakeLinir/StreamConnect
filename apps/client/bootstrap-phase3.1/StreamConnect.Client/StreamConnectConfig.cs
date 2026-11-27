using System;
using System.IO;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectConfig
    {
        public const int CurrentConfigVersion = 4;
        public int ConfigVersion = CurrentConfigVersion;
        public string GatewayUrl = "wss://streamconnect.hundekuchenlive.de/hud";
        public string DeviceAuthBaseUrl = "https://streamconnect.hundekuchenlive.de/";
        public string ChannelId = null;
        public string[] SelectedChannelIds = null;

        public string[] GetPreferredChannels()
        {
            if (SelectedChannelIds == null)
                return string.IsNullOrWhiteSpace(ChannelId) ? new string[0] : new[] { ChannelId };

            return (string[])SelectedChannelIds.Clone();
        }

        public void Save()
        {
            ValidateGeneralSettings();
            ValidateClientSettings();
            int previousVersion = ConfigVersion;
            ConfigVersion = CurrentConfigVersion;
            try
            {
                var store = new StreamConnectSettingsStore(
                    SettingsDirectory
                );
                store.SaveSettings(new ClientSettingsDocuments
                {
                    Hud = CreateHudSettingsDocument(),
                    Filters = CreateFilterSettingsDocument()
                });
                store.WriteGeneral(
                    CreateGeneralDocument(),
                    ValidateGeneralDocument
                );
            }
            catch
            {
                ConfigVersion = previousVersion;
                throw;
            }
        }
        public bool HudVisible = true;
        public int MaxMessages = 5;
        public int HudX = 20;
        public int HudY = 100;
        public int HudWidth = 540;
        public int HudXPercent = 3;
        public int HudYPercent = 15;
        public int HudWidthPercent = 35;
        public int HudHeightPercent = 28;
        public int UiScalePercent = 100;
        public int PreviewResolutionMode =
            StreamConnectClientLogic.PreviewModeAutomatic;
        public int PreviewResolutionPresetIndex = 2;
        public int PreviewCustomWidth = 1366;
        public int PreviewCustomHeight = 768;
        public int HudFontSize = 14;
        public int HudBackgroundOpacity = 65;
        public int MessageLifetimeSeconds = 30;
        public bool ResetTimerOnNewMessage = false;
        public bool HudWordWrap = true;
        public bool ColoredUsernames = true;
        public bool ShowChannelNames = true;
        public bool HideCommands = true;
        public bool HideKnownBots = true;
        public string[] CommandPrefixes = new[] { "!" };
        public string[] KnownBotUsers = new[]
        {
            "nightbot",
            "streamelements",
            "moobot"
        };
        public string[] BlockedUsers = new[]
        {
            "nightbot",
            "streamelements"
        };
        public string[] BlockedTerms = new string[0];
        public bool MatchWholeWords = true;

        public void RestoreHudDefaults()
        {
            ApplyHudSettings(new HudSettingsDocument());
        }

        public void RestoreFilterDefaults()
        {
            ApplyFilterSettings(new FilterSettingsDocument());
        }

        public void ValidateClientSettings()
        {
            CreateHudSettingsDocument().Validate();
            CreateFilterSettingsDocument().Validate();
        }

        public void ValidateGeneralSettings()
        {
            Uri gatewayUri;
            if (string.IsNullOrWhiteSpace(GatewayUrl) ||
                !Uri.TryCreate(
                    GatewayUrl,
                    UriKind.Absolute,
                    out gatewayUri
                ) ||
                (gatewayUri.Scheme != "ws" &&
                 gatewayUri.Scheme != "wss"))
            {
                throw new InvalidOperationException("Invalid gateway URL.");
            }

            if (ChannelId != null &&
                (string.IsNullOrWhiteSpace(ChannelId) ||
                 ChannelId.Length > 32))
            {
                throw new InvalidOperationException(
                    "Invalid Twitch channel ID."
                );
            }

            foreach (char character in ChannelId ?? string.Empty)
            {
                if (character < '0' || character > '9')
                    throw new InvalidOperationException(
                        "Twitch channel ID must contain digits only."
                    );
            }

            if (SelectedChannelIds != null)
            {
                if (SelectedChannelIds.Length > 100)
                    throw new InvalidOperationException(
                        "Too many selected channels."
                    );

                foreach (string id in SelectedChannelIds)
                {
                    if (string.IsNullOrWhiteSpace(id) || id.Length > 128)
                        throw new InvalidOperationException(
                            "Invalid selected channel ID."
                        );
                }
            }
        }

        public static string ConfigPath
        {
            get { return Path.Combine(SettingsDirectory, "config.json"); }
        }

        public static string SettingsDirectory
        {
            get
            {
                return Path.Combine(
                    Application.persistentDataPath,
                    "HKC_StreamConnect"
                );
            }
        }

        public static StreamConnectConfig Load()
        {
            var store = new StreamConnectSettingsStore(SettingsDirectory);
            JObject serialized = store.ReadGeneral(ValidateGeneralDocument);
            bool missingGeneral = serialized == null;
            var config = missingGeneral
                ? new StreamConnectConfig()
                : serialized.ToObject<StreamConnectConfig>();

            if (config == null)
                throw new InvalidOperationException(
                    "Configuration is empty."
                );

            if (missingGeneral)
            {
                config.ConfigVersion = CurrentConfigVersion;
            }
            else if (serialized.Property("ConfigVersion") == null)
            {
                config.ConfigVersion = 0;
            }

            if (config.ConfigVersion > CurrentConfigVersion)
                throw new NotSupportedException(
                    "Configuration version is newer than this client supports."
                );

            bool migratedConfig =
                config.ConfigVersion < CurrentConfigVersion;
            if (config.ConfigVersion < 2)
            {
                StreamConnectMigratedSettings migrated =
                    StreamConnectClientLogic.MigrateLegacySettings(
                        config.HudX,
                        config.HudY,
                        config.HudWidth,
                        config.MaxMessages,
                        config.MessageLifetimeSeconds,
                        Screen.width,
                        Screen.height
                    );

                config.HudXPercent = migrated.XPercent;
                config.HudYPercent = migrated.YPercent;
                config.HudWidthPercent = migrated.WidthPercent;
                config.MaxMessages = migrated.MaxMessages;
                config.MessageLifetimeSeconds =
                    migrated.MessageLifetimeSeconds;
                config.ConfigVersion = 2;
            }

            if (config.ConfigVersion < 3)
            {
                StreamConnectPositionPercentages migrated =
                    StreamConnectClientLogic.MigratePositionPercentages(
                        config.HudXPercent,
                        config.HudYPercent,
                        config.HudWidthPercent,
                        config.HudHeightPercent
                    );

                config.HudXPercent = migrated.X;
                config.HudYPercent = migrated.Y;
                config.ConfigVersion = 3;
            }

            config.ValidateGeneralSettings();
            JObject legacySettings = JObject.FromObject(config);
            ClientSettingsDocuments documents =
                store.LoadSettings(legacySettings);
            config.ApplyHudSettings(documents.Hud);
            config.ApplyFilterSettings(documents.Filters);
            config.ConfigVersion = CurrentConfigVersion;
            config.ValidateGeneralSettings();
            config.ValidateClientSettings();

            if (missingGeneral ||
                migratedConfig ||
                documents.MigratedHud ||
                documents.MigratedFilters)
            {
                config.Save();
            }

            Debug.Log("[HKC StreamConnect] Configuration loaded.");
            return config;
        }

        private HudSettingsDocument CreateHudSettingsDocument()
        {
            return new HudSettingsDocument
            {
                HudVisible = HudVisible,
                MaxMessages = MaxMessages,
                HudXPercent = HudXPercent,
                HudYPercent = HudYPercent,
                HudWidthPercent = HudWidthPercent,
                HudHeightPercent = HudHeightPercent,
                UiScalePercent = UiScalePercent,
                PreviewResolutionMode = PreviewResolutionMode,
                PreviewResolutionPresetIndex =
                    PreviewResolutionPresetIndex,
                PreviewCustomWidth = PreviewCustomWidth,
                PreviewCustomHeight = PreviewCustomHeight,
                HudFontSize = HudFontSize,
                HudBackgroundOpacity = HudBackgroundOpacity,
                MessageLifetimeSeconds = MessageLifetimeSeconds,
                ResetTimerOnNewMessage = ResetTimerOnNewMessage,
                HudWordWrap = HudWordWrap,
                ColoredUsernames = ColoredUsernames,
                ShowChannelNames = ShowChannelNames
            };
        }

        private FilterSettingsDocument CreateFilterSettingsDocument()
        {
            return new FilterSettingsDocument
            {
                HideCommands = HideCommands,
                CommandPrefixes = CommandPrefixes,
                HideKnownBots = HideKnownBots,
                KnownBotUsers = KnownBotUsers,
                BlockedUsers = BlockedUsers,
                BlockedTerms = BlockedTerms,
                MatchWholeWords = MatchWholeWords
            };
        }

        private void ApplyHudSettings(HudSettingsDocument settings)
        {
            HudVisible = settings.HudVisible;
            MaxMessages = settings.MaxMessages;
            HudXPercent = settings.HudXPercent;
            HudYPercent = settings.HudYPercent;
            HudWidthPercent = settings.HudWidthPercent;
            HudHeightPercent = settings.HudHeightPercent;
            UiScalePercent = settings.UiScalePercent;
            PreviewResolutionMode = settings.PreviewResolutionMode;
            PreviewResolutionPresetIndex =
                settings.PreviewResolutionPresetIndex;
            PreviewCustomWidth = settings.PreviewCustomWidth;
            PreviewCustomHeight = settings.PreviewCustomHeight;
            HudFontSize = settings.HudFontSize;
            HudBackgroundOpacity = settings.HudBackgroundOpacity;
            MessageLifetimeSeconds = settings.MessageLifetimeSeconds;
            ResetTimerOnNewMessage = settings.ResetTimerOnNewMessage;
            HudWordWrap = settings.HudWordWrap;
            ColoredUsernames = settings.ColoredUsernames;
            ShowChannelNames = settings.ShowChannelNames;
        }

        private void ApplyFilterSettings(FilterSettingsDocument settings)
        {
            HideCommands = settings.HideCommands;
            CommandPrefixes = (string[])settings.CommandPrefixes.Clone();
            HideKnownBots = settings.HideKnownBots;
            KnownBotUsers = (string[])settings.KnownBotUsers.Clone();
            BlockedUsers = (string[])settings.BlockedUsers.Clone();
            BlockedTerms = (string[])settings.BlockedTerms.Clone();
            MatchWholeWords = settings.MatchWholeWords;
        }

        private JObject CreateGeneralDocument()
        {
            return new JObject
            {
                ["ConfigVersion"] = CurrentConfigVersion,
                ["GatewayUrl"] = GatewayUrl,
                ["DeviceAuthBaseUrl"] = DeviceAuthBaseUrl,
                ["ChannelId"] = ChannelId == null
                    ? (JToken)JValue.CreateNull()
                    : new JValue(ChannelId),
                ["SelectedChannelIds"] =
                    SelectedChannelIds == null
                        ? (JToken)JValue.CreateNull()
                        : JArray.FromObject(SelectedChannelIds)
            };
        }

        private static void ValidateGeneralDocument(JObject json)
        {
            StreamConnectConfig config =
                json.ToObject<StreamConnectConfig>();
            if (config == null)
                throw new InvalidOperationException(
                    "Configuration is empty."
                );

            if (json.Property("ConfigVersion") == null)
                config.ConfigVersion = 0;
            if (config.ConfigVersion > CurrentConfigVersion)
                throw new NotSupportedException(
                    "Configuration version is newer than this client supports."
                );

            config.ValidateGeneralSettings();
        }
    }
}