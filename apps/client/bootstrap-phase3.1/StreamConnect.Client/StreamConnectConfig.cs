using System;
using System.IO;
using Newtonsoft.Json;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectConfig
    {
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
            string path = ConfigPath;
            string directory = Path.GetDirectoryName(path);

            Directory.CreateDirectory(directory);

            string temporaryPath =
                path + "." + Guid.NewGuid().ToString("N") + ".tmp";

            try
            {
                File.WriteAllText(
                    temporaryPath,
                    JsonConvert.SerializeObject(
                        this,
                        Formatting.Indented
                    )
                );

                if (File.Exists(path))
                    File.Replace(temporaryPath, path, null);
                else
                    File.Move(temporaryPath, path);
            }
            finally
            {
                if (File.Exists(temporaryPath))
                    File.Delete(temporaryPath);
            }
        }
        public bool HudVisible = true;
        public int MaxMessages = 8;
        public int HudX = 20;
        public int HudY = 100;
        public int HudWidth = 540;
        public int MessageLifetimeSeconds = 60;
        public bool ResetTimerOnNewMessage = false;

        public static string ConfigPath
        {
            get
            {
                return Path.Combine(
                    Application.persistentDataPath,
                    "HKC_StreamConnect",
                    "config.json"
                );
            }
        }

        public static StreamConnectConfig Load()
        {
            string path = ConfigPath;
            string directory = Path.GetDirectoryName(path);

            if (!Directory.Exists(directory))
                Directory.CreateDirectory(directory);

            if (!File.Exists(path))
            {
                var defaults = new StreamConnectConfig();

                File.WriteAllText(
                    path,
                    JsonConvert.SerializeObject(defaults, Formatting.Indented)
                );

                Debug.Log("[HKC StreamConnect] Default configuration created.");
                return defaults;
            }

            var config = JsonConvert.DeserializeObject<StreamConnectConfig>(
                File.ReadAllText(path)
            );

            if (config == null)
                throw new InvalidOperationException("Configuration is empty.");

            Uri gatewayUri;
            if (string.IsNullOrWhiteSpace(config.GatewayUrl) ||
                !Uri.TryCreate(config.GatewayUrl, UriKind.Absolute, out gatewayUri) ||
                (gatewayUri.Scheme != "ws" && gatewayUri.Scheme != "wss"))
            {
                throw new InvalidOperationException("Invalid gateway URL.");
            }

            if (config.ChannelId != null && (string.IsNullOrWhiteSpace(config.ChannelId) ||
                config.ChannelId.Length > 32))
            {
                throw new InvalidOperationException("Invalid Twitch channel ID.");
            }

            foreach (char c in config.ChannelId ?? string.Empty)
            {
                if (c < '0' || c > '9')
                    throw new InvalidOperationException(
                        "Twitch channel ID must contain digits only."
                    );
            }

            if (config.MaxMessages < 1 || config.MaxMessages > 30)
                throw new InvalidOperationException(
                    "MaxMessages must be between 1 and 30."
                );

            if (config.HudX < 0 || config.HudX > 10000)
                throw new InvalidOperationException(
                    "HudX must be between 0 and 10000."
                );

            if (config.HudY < 0 || config.HudY > 10000)
                throw new InvalidOperationException(
                    "HudY must be between 0 and 10000."
                );

            if (config.HudWidth < 200 || config.HudWidth > 2000)
                throw new InvalidOperationException(
                    "HudWidth must be between 200 and 2000."
                );

            if (config.MessageLifetimeSeconds < 5 ||
                config.MessageLifetimeSeconds > 3600)
            {
                throw new InvalidOperationException(
                    "MessageLifetimeSeconds must be between 5 and 3600."
                );
            }

            if (config.SelectedChannelIds != null)
            {
                if (config.SelectedChannelIds.Length > 100)
                    throw new InvalidOperationException(
                        "Too many selected channels."
                    );

                foreach (string id in config.SelectedChannelIds)
                {
                    if (string.IsNullOrWhiteSpace(id) ||
                        id.Length > 128)
                    {
                        throw new InvalidOperationException(
                            "Invalid selected channel ID."
                        );
                    }
                }
            }

            Debug.Log("[HKC StreamConnect] Configuration loaded.");
            return config;
        }
    }
}