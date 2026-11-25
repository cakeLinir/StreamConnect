using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectMenu : MonoBehaviour
    {
        private bool _open;
        private Vector2 _scroll;

        private StreamConnectGatewayClient _gateway;
        private StreamConnectInputController _inputController;

        private void Start()
        {
            _gateway =
                GetComponent<StreamConnectGatewayClient>();

            _inputController =
                GetComponent<StreamConnectInputController>();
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

            if (open && _gateway != null)
                _gateway.RequestChannelRefresh();
        }

        private void OnDisable()
        {
            SetOpen(false);
        }

        private void OnGUI()
        {
            if (!_open)
                return;

            float width = Mathf.Min(
                640f,
                Screen.width - 40f
            );

            float height = Mathf.Min(
                560f,
                Screen.height - 40f
            );

            if (width < 280f || height < 340f)
                return;

            Rect window = new Rect(
                (Screen.width - width) / 2f,
                (Screen.height - height) / 2f,
                width,
                height
            );

            GUI.Box(
                window,
                "HKC StreamConnect - Einstellungen"
            );

            float x = window.x + 20f;
            float y = window.y + 35f;
            float contentWidth = width - 40f;

            string status = _gateway == null
                ? "Nicht verfuegbar"
                : _gateway.ConnectionStatus;

            GUI.Label(
                new Rect(x, y, contentWidth, 25f),
                "Gateway: " + status
            );

            y += 30f;

            GUI.Label(
                new Rect(x, y, contentWidth, 25f),
                "Oeffentlich verfuegbare Twitch-Kanaele"
            );

            y += 30f;

            bool ready =
                _gateway != null && _gateway.IsReady;

            StreamConnectChannelInfo[] channels =
                _gateway == null
                    ? new StreamConnectChannelInfo[0]
                    : _gateway.GetAvailableChannels();

            float listHeight = height - 255f;

            Rect listRect = new Rect(
                x,
                y,
                contentWidth,
                listHeight
            );

            float innerWidth = contentWidth - 24f;

            float innerHeight = Mathf.Max(
                listHeight - 4f,
                channels.Length * 46f + 10f
            );

            GUI.Box(listRect, "");

            _scroll = GUI.BeginScrollView(
                listRect,
                _scroll,
                new Rect(
                    0f, 0f,
                    innerWidth,
                    innerHeight
                )
            );

            GUIStyle labelStyle =
                new GUIStyle(GUI.skin.label);

            labelStyle.richText = false;

            GUIStyle toggleStyle =
                new GUIStyle(GUI.skin.toggle);

            toggleStyle.richText = false;

            bool previousEnabled = GUI.enabled;

            try
            {
                if (channels.Length == 0)
                {
                    GUI.Label(
                        new Rect(
                            8f, 8f,
                            innerWidth - 16f,
                            30f
                        ),
                        ready
                            ? "Keine oeffentlichen Kanaele verfuegbar."
                            : "Keine aktive Gateway-Verbindung.",
                        labelStyle
                    );
                }

                for (int i = 0; i < channels.Length; i++)
                {
                    var channel = channels[i];

                    float rowY = 5f + i * 46f;

                    bool desired =
                        _gateway.IsChannelDesired(
                            channel.ChannelId
                        );

                    bool confirmed =
                        _gateway.IsChannelConfirmed(
                            channel.ChannelId
                        );

                    GUI.enabled =
                        previousEnabled && ready;

                    bool next = GUI.Toggle(
                        new Rect(
                            8f,
                            rowY,
                            innerWidth - 16f,
                            24f
                        ),
                        desired,
                        channel.DisplayName,
                        toggleStyle
                    );

                    if (next != desired)
                    {
                        _gateway.SetChannelDesired(
                            channel.ChannelId,
                            next
                        );
                    }

                    GUI.enabled = previousEnabled;

                    GUI.Label(
                        new Rect(
                            28f,
                            rowY + 23f,
                            innerWidth - 36f,
                            20f
                        ),
                        "@" + channel.ChannelLogin +
                        (confirmed && desired
                            ? " | Aktiv"
                            : desired
                                ? " | Ausstehend"
                                : ""),
                        labelStyle
                    );
                }
            }
            finally
            {
                GUI.enabled = previousEnabled;
                GUI.EndScrollView();
            }

            y += listHeight + 8f;

            GUI.enabled = previousEnabled && ready;

            if (GUI.Button(
                new Rect(
                    x, y,
                    contentWidth, 30f
                ),
                "Kanalliste aktualisieren"))
            {
                _gateway.RequestChannelRefresh();
            }

            GUI.enabled =
                previousEnabled && _gateway != null;

            y += 36f;

            if (_gateway != null)
            {
                bool visible = _gateway.HudVisible;

                bool nextVisible = GUI.Toggle(
                    new Rect(
                        x, y,
                        contentWidth, 25f
                    ),
                    visible,
                    "Twitch-HUD anzeigen"
                );

                if (nextVisible != visible)
                    _gateway.SetHudVisible(nextVisible);
            }

            y += 28f;

            GUI.enabled = previousEnabled;

            if (_gateway != null)
            {
                GUI.Label(
                    new Rect(
                        x, y,
                        contentWidth, 22f
                    ),
                    _gateway.SettingsStatus,
                    labelStyle
                );
            }

            y += 25f;

            float buttonWidth =
                (contentWidth - 10f) / 2f;

            GUI.enabled =
                previousEnabled &&
                _gateway != null &&
                !_gateway.IsAuthorizationRejected;

            if (GUI.Button(
                new Rect(
                    x, y,
                    buttonWidth, 32f
                ),
                "Neu verbinden"))
            {
                _gateway.RequestReconnect();
            }

            GUI.enabled = previousEnabled;

            if (GUI.Button(
                new Rect(
                    x + buttonWidth + 10f,
                    y,
                    buttonWidth,
                    32f
                ),
                "Schliessen"))
            {
                SetOpen(false);
            }
        }
    }
}