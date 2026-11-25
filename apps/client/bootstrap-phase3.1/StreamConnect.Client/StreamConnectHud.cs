using System.Collections.Generic;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectHud : MonoBehaviour
    {
        private int _maxMessages = 8;
        private int _hudX = 20;
        private int _hudY = 100;
        private int _hudWidth = 540;

        private sealed class TimedChatMessage
        {
            public string Text;
            public float ReceivedAt;
        }

        private readonly Queue<TimedChatMessage> _messages =
            new Queue<TimedChatMessage>();

        private float _messageLifetimeSeconds = 60f;
        private bool _resetTimerOnNewMessage = false;
        private bool _visible = true;

        public void ApplyConfiguration(StreamConnectConfig config)
        {
            if (config == null)
                throw new System.ArgumentNullException("config");

            _visible = config.HudVisible;
            _maxMessages = config.MaxMessages;
            _hudX = config.HudX;
            _hudY = config.HudY;
            _hudWidth = config.HudWidth;
            _messageLifetimeSeconds = config.MessageLifetimeSeconds;
            _resetTimerOnNewMessage = config.ResetTimerOnNewMessage;

            while (_messages.Count > _maxMessages)
                _messages.Dequeue();

            Debug.Log("[HKC StreamConnect] HUD configuration applied.");
        }

        public void ToggleVisibility()
        {
            _visible = !_visible;
        }
        public void AddChatMessage(string message)
        {
            if (string.IsNullOrEmpty(message))
                return;

            float now = Time.unscaledTime;

            RemoveExpiredMessages(now);

            if (_resetTimerOnNewMessage)
            {
                foreach (TimedChatMessage existing in _messages)
                    existing.ReceivedAt = now;
            }

            _messages.Enqueue(new TimedChatMessage
            {
                Text = message,
                ReceivedAt = now
            });

            while (_messages.Count > _maxMessages)
                _messages.Dequeue();
        }

        private void RemoveExpiredMessages(float now)
        {
            while (_messages.Count > 0)
            {
                TimedChatMessage oldest = _messages.Peek();

                if (now - oldest.ReceivedAt < _messageLifetimeSeconds)
                    break;

                _messages.Dequeue();
            }
        }

        private void Update()
        {
            RemoveExpiredMessages(Time.unscaledTime);


        }

        private void OnGUI()
        {
            if (!_visible)
                return;

            const float topPadding = 35f;
            const float bottomPadding = 20f;
            const float lineSpacing = 8f;
            const float sidePadding = 15f;

            float windowX = Mathf.Clamp(
                _hudX, 0f, Mathf.Max(0f, Screen.width - 200f)
            );

            float windowY = Mathf.Clamp(
                _hudY, 0f, Mathf.Max(0f, Screen.height - 80f)
            );

            float windowWidth = Mathf.Min(
                _hudWidth, Screen.width - windowX
            );

            if (windowWidth < 200f)
                return;

            float textWidth = windowWidth - 2f * sidePadding;
            float availableHeight = Screen.height - windowY;

            if (availableHeight < 80f)
                return;

            GUIStyle messageStyle = new GUIStyle(GUI.skin.label);
            messageStyle.wordWrap = true;
            messageStyle.richText = false;
            messageStyle.alignment = TextAnchor.UpperLeft;

            TimedChatMessage[] timedMessages = _messages.ToArray();
            string[] messages = new string[timedMessages.Length];

            for (int i = 0; i < timedMessages.Length; i++)
                messages[i] = timedMessages[i].Text;

            float[] heights = new float[messages.Length];

            for (int i = 0; i < messages.Length; i++)
            {
                heights[i] = Mathf.Max(
                    28f,
                    messageStyle.CalcHeight(
                        new GUIContent(messages[i]), textWidth
                    )
                );
            }

            float contentHeight = 0f;
            int firstVisible = messages.Length;

            for (int i = messages.Length - 1; i >= 0; i--)
            {
                float additionalHeight = heights[i];

                if (firstVisible < messages.Length)
                    additionalHeight += lineSpacing;

                if (topPadding + contentHeight +
                    additionalHeight + bottomPadding > availableHeight)
                {
                    break;
                }

                contentHeight += additionalHeight;
                firstVisible = i;
            }

            if (messages.Length == 0)
            {
                contentHeight = 28f;
            }

            float windowHeight = Mathf.Min(
                availableHeight,
                topPadding + contentHeight + bottomPadding
            );

            GUI.Box(
                new Rect(windowX, windowY, windowWidth, windowHeight),
                "HKC StreamConnect - Twitch Chat"
            );

            float y = windowY + topPadding;

            if (messages.Length == 0)
            {
                GUI.Label(
                    new Rect(
                        windowX + sidePadding,
                        y,
                        textWidth,
                        28f
                    ),
                    "Warte auf Twitch-Nachrichten...",
                    messageStyle
                );
                return;
            }

            for (int i = firstVisible; i < messages.Length; i++)
            {
                GUI.Label(
                    new Rect(
                        windowX + sidePadding,
                        y,
                        textWidth,
                        heights[i]
                    ),
                    messages[i],
                    messageStyle
                );

                y += heights[i] + lineSpacing;
            }
        }
    }
}