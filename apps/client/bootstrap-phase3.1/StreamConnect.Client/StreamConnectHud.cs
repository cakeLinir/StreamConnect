using System.Collections.Generic;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectHud : MonoBehaviour
    {
        private int _maxMessages = 8;

        private readonly Queue<string> _messages = new Queue<string>();
        private bool _visible = true;

        public void ApplyConfiguration(StreamConnectConfig config)
        {
            if (config == null)
                throw new System.ArgumentNullException("config");

            _visible = config.HudVisible;
            _maxMessages = config.MaxMessages;

            while (_messages.Count > _maxMessages)
                _messages.Dequeue();

            Debug.Log("[HKC StreamConnect] HUD configuration applied.");
        }

        public void AddChatMessage(string message)
        {
            if (string.IsNullOrEmpty(message))
                return;

            _messages.Enqueue(message);

            while (_messages.Count > _maxMessages)
                _messages.Dequeue();
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.F8))
                _visible = !_visible;
        }

        private void OnGUI()
        {
            if (!_visible)
                return;

            const float windowX = 20f;
            const float windowY = 100f;
            const float windowWidth = 540f;
            const float textWidth = 510f;
            const float lineSpacing = 8f;

            GUIStyle messageStyle = new GUIStyle(GUI.skin.label);
            messageStyle.wordWrap = true;
            messageStyle.alignment = TextAnchor.UpperLeft;

            float contentHeight = 0f;

            if (_messages.Count == 0)
            {
                contentHeight = Mathf.Max(
                    25f,
                    messageStyle.CalcHeight(
                        new GUIContent("Warte auf Twitch-Nachrichten..."),
                        textWidth
                    )
                );
            }
            else
            {
                foreach (string message in _messages)
                {
                    contentHeight += Mathf.Max(
                        28f,
                        messageStyle.CalcHeight(
                            new GUIContent(message),
                            textWidth
                        )
                    ) + lineSpacing;
                }

                contentHeight -= lineSpacing;
            }

            float windowHeight = 45f + contentHeight + 10f;

            GUI.Box(
                new Rect(windowX, windowY, windowWidth, windowHeight),
                "HKC StreamConnect - Twitch Chat"
            );

            float y = windowY + 35f;

            if (_messages.Count == 0)
            {
                GUI.Label(
                    new Rect(windowX + 15f, y, textWidth, contentHeight),
                    "Warte auf Twitch-Nachrichten...",
                    messageStyle
                );
                return;
            }

            foreach (string message in _messages)
            {
                float messageHeight = Mathf.Max(
                    28f,
                    messageStyle.CalcHeight(
                        new GUIContent(message),
                        textWidth
                    )
                );

                GUI.Label(
                    new Rect(windowX + 15f, y, textWidth, messageHeight),
                    message,
                    messageStyle
                );

                y += messageHeight + lineSpacing;
            }
        }
    }
}
