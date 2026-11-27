using System;
using System.IO;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace HKC.StreamConnect.Client
{
    internal sealed class HudSettingsDocument
    {
        public int SettingsVersion = 1;
        public bool HudVisible = true;
        public int MaxMessages = 5;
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
        public bool ResetTimerOnNewMessage;
        public bool HudWordWrap = true;
        public bool ColoredUsernames = true;
        public bool ShowChannelNames = true;

        public void Validate()
        {
            if (SettingsVersion > 1)
                throw new NotSupportedException(
                    "HUD settings version is newer than this client supports."
                );
            if (SettingsVersion != 1)
                throw new InvalidDataException(
                    "Unsupported HUD settings version."
                );
            if (MaxMessages < 1 || MaxMessages > 20)
                throw new InvalidDataException(
                    "MaxMessages must be between 1 and 20."
                );
            if (HudXPercent < 0 || HudXPercent > 100)
                throw new InvalidDataException(
                    "HudXPercent must be between 0 and 100."
                );
            if (HudYPercent < 0 || HudYPercent > 100)
                throw new InvalidDataException(
                    "HudYPercent must be between 0 and 100."
                );
            if (HudWidthPercent < 15 || HudWidthPercent > 80)
                throw new InvalidDataException(
                    "HudWidthPercent must be between 15 and 80."
                );
            if (HudHeightPercent < 10 || HudHeightPercent > 80)
                throw new InvalidDataException(
                    "HudHeightPercent must be between 10 and 80."
                );
            if (!StreamConnectClientLogic.IsValidUiScalePercent(
                    UiScalePercent))
            {
                throw new InvalidDataException(
                    "UiScalePercent must be between 75 and 200 in steps of 5."
                );
            }
            if (PreviewResolutionMode <
                    StreamConnectClientLogic.PreviewModeAutomatic ||
                PreviewResolutionMode >
                    StreamConnectClientLogic.PreviewModeCustom)
            {
                throw new InvalidDataException(
                    "Invalid preview resolution mode."
                );
            }
            if (PreviewResolutionPresetIndex < 0 ||
                PreviewResolutionPresetIndex >=
                    StreamConnectClientLogic.StandardPreviewResolutions.Length)
            {
                throw new InvalidDataException(
                    "Invalid preview resolution preset."
                );
            }
            if (!StreamConnectClientLogic.IsValidPreviewResolution(
                    PreviewCustomWidth,
                    PreviewCustomHeight))
            {
                throw new InvalidDataException(
                    "Custom preview dimensions must be between 1 and 16384."
                );
            }
            if (HudFontSize < 10 || HudFontSize > 28)
                throw new InvalidDataException(
                    "HudFontSize must be between 10 and 28."
                );
            if (HudBackgroundOpacity < 0 || HudBackgroundOpacity > 100)
                throw new InvalidDataException(
                    "HudBackgroundOpacity must be between 0 and 100."
                );
            if (MessageLifetimeSeconds != 0 &&
                MessageLifetimeSeconds != 10 &&
                MessageLifetimeSeconds != 30 &&
                MessageLifetimeSeconds != 60 &&
                MessageLifetimeSeconds != 120)
            {
                throw new InvalidDataException(
                    "Unsupported message lifetime."
                );
            }
        }

        public void RestoreDefaults()
        {
            HudSettingsDocument defaults = new HudSettingsDocument();
            HudVisible = defaults.HudVisible;
            MaxMessages = defaults.MaxMessages;
            HudXPercent = defaults.HudXPercent;
            HudYPercent = defaults.HudYPercent;
            HudWidthPercent = defaults.HudWidthPercent;
            HudHeightPercent = defaults.HudHeightPercent;
            UiScalePercent = defaults.UiScalePercent;
            PreviewResolutionMode = defaults.PreviewResolutionMode;
            PreviewResolutionPresetIndex =
                defaults.PreviewResolutionPresetIndex;
            PreviewCustomWidth = defaults.PreviewCustomWidth;
            PreviewCustomHeight = defaults.PreviewCustomHeight;
            HudFontSize = defaults.HudFontSize;
            HudBackgroundOpacity = defaults.HudBackgroundOpacity;
            MessageLifetimeSeconds = defaults.MessageLifetimeSeconds;
            ResetTimerOnNewMessage = defaults.ResetTimerOnNewMessage;
            HudWordWrap = defaults.HudWordWrap;
            ColoredUsernames = defaults.ColoredUsernames;
            ShowChannelNames = defaults.ShowChannelNames;
        }
    }

    internal sealed class FilterSettingsDocument
    {
        public int SettingsVersion = 1;
        public bool HideCommands = true;
        public string[] CommandPrefixes = new[] { "!" };
        public bool HideKnownBots = true;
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

        public void Validate()
        {
            if (SettingsVersion > 1)
                throw new NotSupportedException(
                    "Filter settings version is newer than this client supports."
                );
            if (SettingsVersion != 1)
                throw new InvalidDataException(
                    "Unsupported filter settings version."
                );

            ValidateEntries(CommandPrefixes, "CommandPrefixes", 100, 16);
            ValidateEntries(KnownBotUsers, "KnownBotUsers", 100, 64);
            ValidateEntries(BlockedUsers, "BlockedUsers", 100, 64);
            ValidateEntries(BlockedTerms, "BlockedTerms", 100, 256);
        }

        public void RestoreDefaults()
        {
            FilterSettingsDocument defaults = new FilterSettingsDocument();
            HideCommands = defaults.HideCommands;
            CommandPrefixes = (string[])defaults.CommandPrefixes.Clone();
            HideKnownBots = defaults.HideKnownBots;
            KnownBotUsers = (string[])defaults.KnownBotUsers.Clone();
            BlockedUsers = (string[])defaults.BlockedUsers.Clone();
            BlockedTerms = (string[])defaults.BlockedTerms.Clone();
            MatchWholeWords = defaults.MatchWholeWords;
        }

        private static void ValidateEntries(
            string[] values,
            string field,
            int maximumCount,
            int maximumLength)
        {
            if (values == null || values.Length > maximumCount)
                throw new InvalidDataException(
                    field + " has an invalid number of entries."
                );

            foreach (string value in values)
            {
                if (string.IsNullOrWhiteSpace(value) ||
                    value.Trim().Length > maximumLength)
                {
                    throw new InvalidDataException(
                        field + " contains an invalid entry."
                    );
                }
            }
        }
    }

    internal sealed class ClientSettingsDocuments
    {
        public HudSettingsDocument Hud;
        public FilterSettingsDocument Filters;
        public bool MigratedHud;
        public bool MigratedFilters;
    }

    internal sealed class StreamConnectSettingsStore
    {
        public const string HudFileName = "hud-settings.json";
        public const string FilterFileName = "filters.json";

        private readonly AtomicJsonSettingsFiles _files;

        public StreamConnectSettingsStore(string directory)
        {
            _files = new AtomicJsonSettingsFiles(directory);
        }

        public JObject ReadGeneral(Action<JObject> validate)
        {
            return _files.Read("config.json", validate);
        }

        public void WriteGeneral(
            JObject document,
            Action<JObject> validate)
        {
            _files.Write("config.json", document, validate);
        }

        public ClientSettingsDocuments LoadSettings(JObject legacyConfig)
        {
            HudSettingsDocument hud = ReadHud();
            FilterSettingsDocument filters = ReadFilters();
            bool migrateHud = hud == null;
            bool migrateFilters = filters == null;

            if (migrateHud)
            {
                hud = legacyConfig == null
                    ? new HudSettingsDocument()
                    : legacyConfig.ToObject<HudSettingsDocument>();
                if (hud == null)
                    hud = new HudSettingsDocument();
                hud.Validate();
            }

            if (migrateFilters)
            {
                filters = legacyConfig == null
                    ? new FilterSettingsDocument()
                    : legacyConfig.ToObject<FilterSettingsDocument>();
                if (filters == null)
                    filters = new FilterSettingsDocument();
                filters.Validate();
            }

            if (migrateHud)
                SaveHud(hud);
            if (migrateFilters)
                SaveFilters(filters);

            return new ClientSettingsDocuments
            {
                Hud = hud,
                Filters = filters,
                MigratedHud = migrateHud,
                MigratedFilters = migrateFilters
            };
        }

        public void SaveSettings(ClientSettingsDocuments documents)
        {
            if (documents == null ||
                documents.Hud == null ||
                documents.Filters == null)
            {
                throw new ArgumentNullException("documents");
            }

            SaveHud(documents.Hud);
            SaveFilters(documents.Filters);
        }

        public void SaveHud(HudSettingsDocument document)
        {
            if (document == null)
                throw new ArgumentNullException("document");
            document.Validate();
            _files.Write(
                HudFileName,
                JObject.FromObject(document),
                ValidateHudJson
            );
        }

        public void SaveFilters(FilterSettingsDocument document)
        {
            if (document == null)
                throw new ArgumentNullException("document");
            document.Validate();
            _files.Write(
                FilterFileName,
                JObject.FromObject(document),
                ValidateFiltersJson
            );
        }

        private HudSettingsDocument ReadHud()
        {
            JObject json = _files.Read(HudFileName, ValidateHudJson);
            return json == null
                ? null
                : json.ToObject<HudSettingsDocument>();
        }

        private FilterSettingsDocument ReadFilters()
        {
            JObject json = _files.Read(
                FilterFileName,
                ValidateFiltersJson
            );
            return json == null
                ? null
                : json.ToObject<FilterSettingsDocument>();
        }

        private static void ValidateHudJson(JObject json)
        {
            HudSettingsDocument document =
                json.ToObject<HudSettingsDocument>();
            if (document == null)
                throw new InvalidDataException("HUD settings are empty.");
            document.Validate();
        }

        private static void ValidateFiltersJson(JObject json)
        {
            FilterSettingsDocument document =
                json.ToObject<FilterSettingsDocument>();
            if (document == null)
                throw new InvalidDataException("Filter settings are empty.");
            document.Validate();
        }
    }

    internal sealed class AtomicJsonSettingsFiles
    {
        private readonly string _directory;

        public AtomicJsonSettingsFiles(string directory)
        {
            if (string.IsNullOrWhiteSpace(directory))
                throw new ArgumentException(
                    "A settings directory is required.",
                    "directory"
                );
            _directory = directory;
        }

        public JObject Read(
            string fileName,
            Action<JObject> validate)
        {
            string path = GetPath(fileName);
            string backupPath = path + ".bak";

            if (!File.Exists(path))
            {
                if (!File.Exists(backupPath))
                    return null;

                JObject recovered = ReadValidated(backupPath, validate);
                RestoreBackup(path, backupPath);
                return recovered;
            }

            try
            {
                return ReadValidated(path, validate);
            }
            catch (NotSupportedException)
            {
                throw;
            }
            catch (Exception primaryError)
            {
                if (!File.Exists(backupPath))
                {
                    throw new InvalidDataException(
                        "Settings file is invalid and has no valid backup: " +
                        fileName,
                        primaryError
                    );
                }

                JObject recovered;
                try
                {
                    recovered = ReadValidated(backupPath, validate);
                }
                catch (Exception backupError)
                {
                    throw new InvalidDataException(
                        "Settings file and its backup are invalid: " +
                        fileName,
                        new AggregateException(
                            primaryError,
                            backupError
                        )
                    );
                }

                PreserveCorruptFile(path);
                RestoreBackup(path, backupPath);
                return recovered;
            }
        }

        public void Write(
            string fileName,
            JObject document,
            Action<JObject> validate)
        {
            if (document == null)
                throw new ArgumentNullException("document");
            validate(document);

            string path = GetPath(fileName);
            Directory.CreateDirectory(_directory);

            JObject existing = Read(fileName, validate);
            if (existing != null && JToken.DeepEquals(existing, document))
                return;

            if (File.Exists(path))
                CreateBackup(path);

            string temporaryPath = NewTemporaryPath(path);
            try
            {
                File.WriteAllText(
                    temporaryPath,
                    document.ToString(Formatting.Indented),
                    new UTF8Encoding(false)
                );
                ReplaceFile(temporaryPath, path);
            }
            finally
            {
                if (File.Exists(temporaryPath))
                    File.Delete(temporaryPath);
            }
        }

        private string GetPath(string fileName)
        {
            return Path.Combine(_directory, fileName);
        }

        private static JObject ReadValidated(
            string path,
            Action<JObject> validate)
        {
            JToken token = JToken.Parse(File.ReadAllText(path));
            JObject document = token as JObject;
            if (document == null)
                throw new InvalidDataException(
                    "Settings document must be a JSON object."
                );

            validate(document);
            return document;
        }

        private static void CreateBackup(string path)
        {
            string backupPath = path + ".bak";
            string temporaryPath = NewTemporaryPath(backupPath);
            try
            {
                File.Copy(path, temporaryPath);
                ReplaceFile(temporaryPath, backupPath);
            }
            finally
            {
                if (File.Exists(temporaryPath))
                    File.Delete(temporaryPath);
            }
        }

        private static void PreserveCorruptFile(string path)
        {
            string preservedPath =
                path + ".corrupt." + Guid.NewGuid().ToString("N");
            File.Move(path, preservedPath);
        }

        private static void RestoreBackup(
            string path,
            string backupPath)
        {
            string temporaryPath = NewTemporaryPath(path);
            try
            {
                File.Copy(backupPath, temporaryPath);
                ReplaceFile(temporaryPath, path);
            }
            finally
            {
                if (File.Exists(temporaryPath))
                    File.Delete(temporaryPath);
            }
        }

        private static string NewTemporaryPath(string path)
        {
            return path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        }

        private static void ReplaceFile(
            string temporaryPath,
            string destinationPath)
        {
            if (File.Exists(destinationPath))
                File.Replace(temporaryPath, destinationPath, null);
            else
                File.Move(temporaryPath, destinationPath);
        }
    }
}
