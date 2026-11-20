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

            int visibleRows = Mathf.Max(1, _messages.Count);
            float windowHeight = 50f + visibleRows * 30f;

            GUI.Box(
                new Rect(20, 100, 540, windowHeight),
                "HKC StreamConnect - Twitch Chat"
            );

            int y = 135;

            if (_messages.Count == 0)
            {
                GUI.Label(
                    new Rect(35, y, 510, 25),
                    "Warte auf Twitch-Nachrichten..."
                );
                return;
            }

            foreach (string message in _messages)
            {
                GUI.Label(
                    new Rect(35, y, 510, 28),
                    message
                );

                y += 30;
            }
        }
    }
}
