using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectMenu : MonoBehaviour
    {
        private bool _open;
        private StreamConnectHud _hud;
        private StreamConnectInputController _inputController;

        private void Start()
        {
            _hud = GetComponent<StreamConnectHud>();
            _inputController = GetComponent<StreamConnectInputController>();
        }

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.F8))
                SetOpen(!_open);
        }

        private void SetOpen(bool open)
        {
            _open = open;

            if (_inputController != null)
                _inputController.SetMenuOpen(open);
        }

        private void OnDisable()
        {
            SetOpen(false);
        }
        private void OnGUI()
        {
            if (!_open)
                return;

            float width = Mathf.Min(480f, Screen.width - 40f);
            float height = 280f;

            if (width < 250f || Screen.height < 320f)
                return;

            Rect window = new Rect(
                (Screen.width - width) / 2f,
                (Screen.height - height) / 2f,
                width,
                height
            );

            GUI.Box(window, "HKC StreamConnect - Einstellungen");

            float x = window.x + 20f;
            float y = window.y + 45f;
            float contentWidth = width - 40f;

            GUI.Label(
                new Rect(x, y, contentWidth, 25f),
                "Twitch-Integration"
            );

            GUI.Label(
                new Rect(x, y + 35f, contentWidth, 25f),
                "Ingame-Einstellungen: Phase 3.9.1"
            );

            GUI.Label(
                new Rect(x, y + 65f, contentWidth, 25f),
                "OAuth-Verbindung folgt in einer spaeteren Phase."
            );

            if (GUI.Button(
                new Rect(x, y + 105f, contentWidth, 35f),
                "Twitch-HUD ein-/ausblenden"))
            {
                if (_hud != null)
                    _hud.ToggleVisibility();
            }

            if (GUI.Button(
                new Rect(x, y + 155f, contentWidth, 35f),
                "Schliessen"))
            {
                SetOpen(false);
            }
        }
    }
}