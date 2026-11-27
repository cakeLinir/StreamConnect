using System;
using System.Collections.Generic;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectHud : MonoBehaviour
    {
        private readonly List<StreamConnectChatMessage> _messages =
            new List<StreamConnectChatMessage>();

        private StreamConnectConfig _config;
        private StreamConnectMenu _menu;

        private void Start()
        {
            _menu = GetComponent<StreamConnectMenu>();
        }

        public void ApplyConfiguration(StreamConnectConfig config)
        {
            if (config == null)
                throw new ArgumentNullException("config");

            _config = config;

            while (_messages.Count > config.MaxMessages)
                _messages.RemoveAt(0);

            Debug.Log("[HKC StreamConnect] HUD configuration applied.");
        }

        public void ToggleVisibility()
        {
            if (_config != null)
                _config.HudVisible = !_config.HudVisible;
        }

        public bool AddChatMessage(
            string channelName,
            string userLogin,
            string userDisplayName,
            string text)
        {
            if (_config == null || string.IsNullOrEmpty(text))
                return false;

            return StreamConnectClientLogic.TryAddVisibleMessage(
                _messages,
                new StreamConnectChatMessage
                {
                    ChannelName = channelName ?? string.Empty,
                    UserLogin = userLogin ?? string.Empty,
                    UserDisplayName = userDisplayName ?? string.Empty,
                    Text = text
                },
                _config.MaxMessages,
                _config.MessageLifetimeSeconds,
                _config.ResetTimerOnNewMessage,
                Time.unscaledTime,
                _config.HideCommands,
                _config.CommandPrefixes,
                _config.HideKnownBots,
                _config.KnownBotUsers,
                _config.BlockedUsers,
                _config.BlockedTerms,
                _config.MatchWholeWords
            );
        }

        private void Update()
        {
            if (_config != null)
            {
                StreamConnectClientLogic.RemoveExpiredMessages(
                    _messages,
                    _config.MessageLifetimeSeconds,
                    Time.unscaledTime
                );
            }
        }

        private void OnGUI()
        {
            if (_config == null ||
                !_config.HudVisible ||
                (_menu != null && _menu.IsOpen))
            {
                return;
            }

            StreamConnectHudBounds bounds =
                StreamConnectClientLogic.CalculateHudBounds(
                    Screen.width,
                    Screen.height,
                    _config.HudXPercent,
                    _config.HudYPercent,
                    _config.HudWidthPercent,
                    _config.HudHeightPercent
                );

            if (bounds.Width < 1f || bounds.Height < 1f)
                return;

            Color previousColor = GUI.color;
            GUI.color = new Color(
                previousColor.r,
                previousColor.g,
                previousColor.b,
                previousColor.a *
                (_config.HudBackgroundOpacity / 100f)
            );
            GUI.Box(
                new Rect(
                    bounds.X,
                    bounds.Y,
                    bounds.Width,
                    bounds.Height
                ),
                ""
            );
            GUI.color = previousColor;
            GUI.Label(
                new Rect(
                    bounds.X + 10f,
                    bounds.Y + 4f,
                    Mathf.Max(0f, bounds.Width - 20f),
                    22f
                ),
                "HKC StreamConnect - Twitch Chat"
            );

            const float horizontalPadding = 10f;
            const float verticalPadding = 8f;
            const float headerHeight = 28f;
            const float messageSpacing = 4f;

            Rect messageArea = new Rect(
                bounds.X + horizontalPadding,
                bounds.Y + headerHeight,
                Mathf.Max(0f, bounds.Width - 2f * horizontalPadding),
                Mathf.Max(
                    0f,
                    bounds.Height - headerHeight - verticalPadding
                )
            );

            if (messageArea.width <= 0f || messageArea.height <= 0f)
                return;

            GUIStyle messageStyle = new GUIStyle(GUI.skin.label);
            messageStyle.fontSize = _config.HudFontSize;
            messageStyle.wordWrap = _config.HudWordWrap;
            messageStyle.richText = true;
            messageStyle.alignment = TextAnchor.UpperLeft;

            var visible = new List<StreamConnectChatMessage>();
            var heights = new List<float>();
            float usedHeight = 0f;

            for (int i = _messages.Count - 1; i >= 0; i--)
            {
                StreamConnectChatMessage message = _messages[i];
                float messageHeight = Mathf.Max(
                    messageStyle.lineHeight,
                    messageStyle.CalcHeight(
                        new GUIContent(FormatMessage(message)),
                        messageArea.width
                    )
                );

                float nextHeight = usedHeight +
                    (visible.Count == 0 ? 0f : messageSpacing) +
                    messageHeight;

                if (visible.Count > 0 &&
                    nextHeight > messageArea.height)
                {
                    break;
                }

                visible.Add(message);
                heights.Add(messageHeight);
                usedHeight = nextHeight;
            }

            GUI.BeginGroup(messageArea);

            if (visible.Count == 0)
            {
                GUI.Label(
                    new Rect(0f, 0f, messageArea.width, 24f),
                    "Warte auf Twitch-Nachrichten...",
                    messageStyle
                );
            }
            else
            {
                float y = 0f;
                for (int i = visible.Count - 1; i >= 0; i--)
                {
                    GUI.Label(
                        new Rect(
                            0f,
                            y,
                            messageArea.width,
                            heights[i]
                        ),
                        FormatMessage(visible[i]),
                        messageStyle
                    );

                    y += heights[i] + messageSpacing;
                }
            }

            GUI.EndGroup();
        }

        private string FormatMessage(StreamConnectChatMessage message)
        {
            string result = string.Empty;

            if (_config.ShowChannelNames &&
                !string.IsNullOrWhiteSpace(message.ChannelName))
            {
                result += "[" + EscapeRichText(message.ChannelName) + "] ";
            }

            string displayName = string.IsNullOrWhiteSpace(
                message.UserDisplayName)
                ? message.UserLogin
                : message.UserDisplayName;
            string safeName = EscapeRichText(displayName);

            if (_config.ColoredUsernames)
            {
                result += "<color=#" + GetUsernameColor(message.UserLogin) +
                    ">" + safeName + "</color>";
            }
            else
            {
                result += safeName;
            }

            return result + ": " + EscapeRichText(message.Text);
        }

        private static string GetUsernameColor(string login)
        {
            string[] colors =
            {
                "FF6B6B",
                "4ECDC4",
                "FFD166",
                "7AA2F7",
                "C792EA",
                "F78C6C",
                "82AAFF",
                "C3E88D"
            };

            unchecked
            {
                int hash = 17;
                foreach (char value in login ?? string.Empty)
                    hash = hash * 31 + char.ToLowerInvariant(value);

                return colors[(hash & int.MaxValue) % colors.Length];
            }
        }

        private static string EscapeRichText(string value)
        {
            return (value ?? string.Empty)
                .Replace("&", "&amp;")
                .Replace("<", "&lt;")
                .Replace(">", "&gt;");
        }
    }
}
