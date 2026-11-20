using System;
using System.IO;
using Newtonsoft.Json;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectConfig
    {
        public string GatewayUrl = "ws://127.0.0.1:3004/hud";
        public string ChannelId = "188605284";
        public bool HudVisible = true;
        public int MaxMessages = 8;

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

            if (string.IsNullOrWhiteSpace(config.ChannelId) ||
                config.ChannelId.Length > 32)
            {
                throw new InvalidOperationException("Invalid Twitch channel ID.");
            }

            foreach (char c in config.ChannelId)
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

            Debug.Log("[HKC StreamConnect] Configuration loaded.");
            return config;
        }
    }
}