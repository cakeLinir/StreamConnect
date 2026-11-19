using System.Collections.Generic;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectHud : MonoBehaviour
    {
        private const int MaxMessages = 8;

        private readonly Queue<string> _messages = new Queue<string>();
        private bool _visible = true;

        public void AddChatMessage(string message)
        {
            if (string.IsNullOrEmpty(message))
                return;

            _messages.Enqueue(message);

            while (_messages.Count > MaxMessages)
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

            GUI.Box(
                new Rect(20, 100, 540, 300),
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
