using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectMenu : MonoBehaviour
    {
        private enum ResetTarget
        {
            None,
            Hud,
            Filters
        }

        private const int CreatorTabIndex = 4;

        private Task<StreamConnectCreatorStatus>
            _creatorStatusTask;

        private CancellationTokenSource
            _creatorStatusCancellation;

        private StreamConnectCreatorStatus
            _creatorStatus;

        private bool _discardCreatorStatus;

        private float _nextCreatorPollAt;
        private float _nextCreatorRequestAllowedAt;

        private Task<StreamConnectPairingResult>
            _pairingTask;

        private CancellationTokenSource
            _pairingCancellation;

        private StreamConnectPairingResult
            _pairingResult;

        private bool _discardPairingResult;
        private bool _pairingCopied;

        private string _pairingStatus =
            "Noch kein Kopplungscode erstellt.";

        private bool _open;
        private bool _textControlFocused;
        private bool _focusResetPending;
        private int _tab;
        private ResetTarget _pendingReset;
        private Vector2 _pageScroll;
        private Vector2 _channelScroll;
        private Rect _activeWindowRect;
        private string _commandPrefixesDraft;
        private string _blockedUsersDraft;
        private string _blockedTermsDraft;
        private readonly Dictionary<string, string> _numericDrafts =
            new Dictionary<string, string>();
        private string _numericValidationMessage;

        private StreamConnectGatewayClient _gateway;
        private StreamConnectInputController _inputController;

        private static readonly string[] StandardPreviewResolutionLabels =
            CreateStandardPreviewResolutionLabels();

        public bool IsOpen
        {
            get { return _open; }
        }

        private const string TwitchConnectUrl =
            "https://streamconnect.hundekuchenlive.de/auth/twitch/start";
        private const string CreatorDashboardUrl =
            "https://streamconnect.hundekuchenlive.de/dashboard";

        private static readonly string[] TabNames =
        {
            "Kanaele",
            "Darstellung",
            "Filter",
            "Verbindung",
            "Creator"
        };

        private static readonly string[] PreviewModeLabels =
        {
            "Automatisch",
            "Standard",
            "Benutzerdefiniert"
        };

        private void Start()
        {
            _gateway = GetComponent<StreamConnectGatewayClient>();
            _inputController = GetComponent<StreamConnectInputController>();
        }

        private void Update()
        {
            UpdatePairingRequest();
            UpdateCreatorStatus();

            if (Input.GetKeyDown(KeyCode.F8) &&
                !_textControlFocused)
            {
                SetOpen(!_open);
            }
        }

        private void SetOpen(bool open)
        {
            bool wasOpen = _open;
            _open = open;

            if (wasOpen && !open)
            {
                DiscardPairingView();

                _textControlFocused = false;
                ClearTextDrafts();
                ClearNumericDrafts();
                _pendingReset = ResetTarget.None;
                if (_gateway != null)
                    _gateway.FlushSettings();
            }
            else if (!wasOpen && open)
            {
                _focusResetPending = true;
            }

            if (_inputController != null)
                _inputController.SetMenuOpen(open);

            if (open && !wasOpen && _gateway != null)
                _gateway.RequestChannelRefresh();
        }

        private void OnDisable()
        {
            SetOpen(false);
            DiscardPairingView();
        }

        private void OnDestroy()
        {
            DiscardPairingView();
            DisposeCreatorStatusTask();

            var task = _pairingTask;
            var cancellation = _pairingCancellation;

            _pairingTask = null;
            _pairingCancellation = null;

            if (task != null && cancellation != null)
            {
                // Dispose only after the request stops using its token.
                // This continuation performs no Unity operations.
                _ = task.ContinueWith(
                    completed =>
                    {
                        if (completed.IsFaulted)
                            _ = completed.Exception;

                        cancellation.Dispose();
                    },
                    TaskScheduler.Default
                );
            }
            else if (cancellation != null)
            {
                cancellation.Dispose();
            }
        }

        private void OnGUI()
        {
            if (!_open)
                return;

            StreamConnectConfig config = GetConfiguration();
            int uiScalePercent = config == null
                ? 100
                : config.UiScalePercent;
            StreamConnectUiLayout layout =
                StreamConnectClientLogic.CalculateSettingsWindowLayout(
                    Screen.width,
                    Screen.height,
                    uiScalePercent
                );

            int previousDepth = GUI.depth;
            Matrix4x4 previousMatrix = GUI.matrix;
            GUI.depth = -100;
            GUI.matrix = previousMatrix * Matrix4x4.Scale(
                new Vector3(layout.Scale, layout.Scale, 1f)
            );

            try
            {
                if (_focusResetPending)
                {
                    GUI.FocusControl(null);
                    _focusResetPending = false;
                }

                _activeWindowRect = new Rect(
                    layout.X,
                    layout.Y,
                    layout.Width,
                    layout.Height
                );

                if (layout.ShowResolutionWarning)
                {
                    GUI.ModalWindow(
                        GetInstanceID(),
                        _activeWindowRect,
                        DrawResolutionWarning,
                        "",
                        GUI.skin.window
                    );
                }
                else
                {
                    GUI.ModalWindow(
                        GetInstanceID(),
                        _activeWindowRect,
                        DrawMenuWindow,
                        "",
                        GUI.skin.window
                    );
                }
            }
            finally
            {
                GUI.matrix = previousMatrix;
                GUI.depth = previousDepth;
            }

            ConsumeUnhandledInput();
        }

        private void DrawMenuWindow(int windowId)
        {
            float width = _activeWindowRect.width;
            float height = _activeWindowRect.height;
            Color previousColor = GUI.color;

            GUI.color = new Color(0.08f, 0.08f, 0.08f, 0.97f);
            GUI.DrawTexture(
                new Rect(0f, 0f, width, height),
                Texture2D.whiteTexture
            );
            GUI.color = new Color(0.72f, 0.08f, 0.12f, 1f);
            GUI.DrawTexture(
                new Rect(0f, 0f, width, 4f),
                Texture2D.whiteTexture
            );
            GUI.color = previousColor;

            float x = 12f;
            float contentWidth = width - 24f;
            GUI.Label(
                new Rect(x, 7f, contentWidth, 24f),
                "HKC StreamConnect - Einstellungen"
            );

            if (_pendingReset != ResetTarget.None)
            {
                DrawResetConfirmation(width, height);
                return;
            }

            float tabsY = 32f;

            int tabColumns =
                contentWidth < 500f
                    ? 3
                    : TabNames.Length;

            int tabRows =
                (TabNames.Length + tabColumns - 1) /
                tabColumns;

            float tabWidth =
                contentWidth / tabColumns;

            float tabsHeight =
                34f + (tabRows - 1) * 31f;

            for (int i = 0; i < TabNames.Length; i++)
            {
                bool selected = _tab == i;
                bool next = GUI.Toggle(
                    new Rect(
                        x + (i % tabColumns) * tabWidth,
                        tabsY + (i / tabColumns) * 31f,
                        tabWidth - 3f,
                        28f
                    ),
                    selected,
                    TabNames[i],
                    GUI.skin.button
                );

                if (!selected && next)
                {
                    if (_tab == CreatorTabIndex)
                        DiscardPairingView();

                    _tab = i;
                    _pageScroll = Vector2.zero;
                    GUI.FocusControl(null);
                    _textControlFocused = false;
                    ClearTextDrafts();
                    ClearNumericDrafts();
                }
            }

            Rect page = new Rect(
                x,
                tabsY + tabsHeight,
                contentWidth,
                Mathf.Max(
                    1f,
                    height - 122f - (tabsHeight - 34f)
                )
            );

            bool previousEnabled = GUI.enabled;
            switch (_tab)
            {
                case 0:
                    DrawChannels(page);
                    break;
                case 1:
                    DrawAppearance(page);
                    break;
                case 2:
                    DrawFilters(page);
                    break;
                case CreatorTabIndex:
                    DrawCreator(page);
                    break;

                default:
                    DrawConnection(page);
                    break;
            }
            GUI.enabled = previousEnabled;

            GUI.color = new Color(0.30f, 0.30f, 0.30f, 1f);
            GUI.DrawTexture(
                new Rect(x, height - 56f, contentWidth, 1f),
                Texture2D.whiteTexture
            );
            GUI.color = previousColor;

            string status = _numericValidationMessage ??
                (_gateway == null
                ? "Gateway nicht verfuegbar"
                : _gateway.SettingsStatus);
            GUI.Label(
                new Rect(x, height - 48f, contentWidth - 150f, 22f),
                status
            );

            if (GUI.Button(
                new Rect(width - 132f, height - 48f, 120f, 30f),
                "Schliessen"))
            {
                SetOpen(false);
            }

            if (_open)
            {
                string focusedControl = GUI.GetNameOfFocusedControl();
                _textControlFocused =
                    focusedControl == "commandPrefixes" ||
                    focusedControl == "blockedUsers" ||
                    focusedControl == "blockedTerms" ||
                    focusedControl.StartsWith(
                        "numeric_",
                        StringComparison.Ordinal
                    );
            }
            else
            {
                _textControlFocused = false;
            }
        }

        private void DrawResolutionWarning(int windowId)
        {
            float width = _activeWindowRect.width;
            float height = _activeWindowRect.height;
            Color previousColor = GUI.color;
            GUI.color = new Color(0.08f, 0.08f, 0.08f, 0.97f);
            GUI.DrawTexture(
                new Rect(0f, 0f, width, height),
                Texture2D.whiteTexture
            );
            GUI.color = previousColor;

            GUI.Label(
                new Rect(
                    8f,
                    8f,
                    Mathf.Max(0f, width - 16f),
                    Mathf.Max(0f, Mathf.Min(52f, height - 48f))
                ),
                "Aufloesung zu klein. Bitte vergroessern oder das Menue schliessen."
            );
            if (GUI.Button(
                new Rect(
                    Mathf.Max(4f, width - 124f),
                    Mathf.Max(4f, height - 36f),
                    120f,
                    30f
                ),
                "Schliessen"))
            {
                SetOpen(false);
            }
        }

        private void DrawResetConfirmation(float width, float height)
        {
            float boxWidth = Mathf.Min(width - 24f, 480f);
            float boxHeight = Mathf.Min(height - 48f, 170f);
            float x = (width - boxWidth) / 2f;
            float y = (height - boxHeight) / 2f;
            GUI.Box(new Rect(x, y, boxWidth, boxHeight), "");

            string title = _pendingReset == ResetTarget.Hud
                ? "Darstellungsstandards wiederherstellen?"
                : "Filterstandards wiederherstellen?";
            GUI.Label(
                new Rect(x + 12f, y + 12f, boxWidth - 24f, 30f),
                title
            );
            GUI.Label(
                new Rect(x + 12f, y + 46f, boxWidth - 24f, 40f),
                "Nur diese Einstellungsgruppe wird zurueckgesetzt."
            );

            float buttonWidth = Mathf.Min(150f, (boxWidth - 36f) / 2f);
            float buttonsY = y + boxHeight - 42f;
            if (GUI.Button(
                new Rect(x + 12f, buttonsY, buttonWidth, 30f),
                "Zuruecksetzen"
            ))
            {
                ResetTarget target = _pendingReset;
                _pendingReset = ResetTarget.None;
                ClearTextDrafts();
                ClearNumericDrafts();
                if (_gateway != null)
                {
                    if (target == ResetTarget.Hud)
                        _gateway.RestoreHudDefaults();
                    else if (target == ResetTarget.Filters)
                        _gateway.RestoreFilterDefaults();
                }
            }

            if (GUI.Button(
                new Rect(
                    x + boxWidth - buttonWidth - 12f,
                    buttonsY,
                    buttonWidth,
                    30f
                ),
                "Abbrechen"
            ))
            {
                _pendingReset = ResetTarget.None;
            }
        }

        private static void ConsumeUnhandledInput()
        {
            Event current = Event.current;
            if (current == null ||
                current.type == EventType.Used ||
                current.type == EventType.Layout ||
                current.type == EventType.Repaint)
            {
                return;
            }

            if (current.isMouse ||
                current.type == EventType.ScrollWheel ||
                current.type == EventType.KeyDown ||
                current.type == EventType.KeyUp ||
                current.type == EventType.ValidateCommand ||
                current.type == EventType.ExecuteCommand)
            {
                current.Use();
            }
        }

        private void DrawChannels(Rect viewport)
        {
            StreamConnectChannelInfo[] channels = _gateway == null
                ? new StreamConnectChannelInfo[0]
                : _gateway.GetAvailableChannels();

            float innerHeight = Mathf.Max(
                viewport.height,
                70f + channels.Length * 48f
            );

            _channelScroll = GUI.BeginScrollView(
                viewport,
                _channelScroll,
                new Rect(0f, 0f, viewport.width - 20f, innerHeight)
            );

            float width = viewport.width - 40f;
            GUI.Label(
                new Rect(8f, 4f, width, 24f),
                "Oeffentlich verfuegbare Twitch-Kanaele"
            );

            bool ready = _gateway != null && _gateway.IsReady;
            if (channels.Length == 0)
            {
                GUI.Label(
                    new Rect(8f, 34f, width, 28f),
                    ready
                        ? "Keine oeffentlichen Kanaele verfuegbar."
                        : "Keine aktive Gateway-Verbindung."
                );
            }

            bool previousEnabled = GUI.enabled;
            GUI.enabled = previousEnabled && ready;

            for (int i = 0; i < channels.Length; i++)
            {
                StreamConnectChannelInfo channel = channels[i];
                float rowY = 34f + i * 48f;
                bool desired = _gateway.IsChannelDesired(channel.ChannelId);
                bool confirmed = _gateway.IsChannelConfirmed(channel.ChannelId);

                bool next = GUI.Toggle(
                    new Rect(8f, rowY, width, 24f),
                    desired,
                    channel.DisplayName
                );

                if (next != desired)
                {
                    _gateway.SetChannelDesired(channel.ChannelId, next);
                }

                GUI.Label(
                    new Rect(30f, rowY + 23f, width - 22f, 20f),
                    "@" + channel.ChannelLogin +
                    (confirmed && desired
                        ? " | Aktiv"
                        : desired
                            ? " | Ausstehend"
                            : "")
                );
            }

            GUI.enabled = previousEnabled && ready;
            float refreshY = 40f + channels.Length * 48f;
            if (GUI.Button(
                new Rect(8f, refreshY, width, 30f),
                "Kanalliste aktualisieren"))
            {
                _gateway.RequestChannelRefresh();
            }

            GUI.enabled = previousEnabled;
            GUI.EndScrollView();
        }

        private void DrawAppearance(Rect viewport)
        {
            StreamConnectConfig config = GetConfiguration();
            if (config == null)
                return;

            float contentHeight = 1800f;
            BeginPageScroll(viewport, contentHeight);
            float width = viewport.width - 42f;
            float y = 4f;

            GUI.Label(new Rect(8f, y, width, 24f), "Live-Vorschau");
            y += 26f;

            Rect preview = new Rect(8f, y, width, 180f);
            GUI.Box(preview, "");
            StreamConnectResolution previewResolution =
                GetPreviewResolution(config);
            DrawPreview(preview, config, previewResolution);
            y += 188f;

            GUI.Label(new Rect(8f, y, width, 24f), "Position (neun Vorgaben)");
            y += 26f;

            string[] positions =
            {
                "Oben links", "Oben mittig", "Oben rechts",
                "Mitte links", "Mitte", "Mitte rechts",
                "Unten links", "Unten mittig", "Unten rechts"
            };

            for (int i = 0; i < positions.Length; i++)
            {
                int column = i % 3;
                int row = i / 3;
                if (GUI.Button(
                    new Rect(
                        8f + column * (width / 3f),
                        y + row * 28f,
                        width / 3f - 4f,
                        25f
                    ),
                    positions[i]))
                {
                    UpdateConfiguration(c =>
                    {
                        c.HudXPercent = column == 0
                            ? 0
                            : column == 1
                                ? 50
                                : 100;
                        c.HudYPercent = row == 0
                            ? 0
                            : row == 1
                                ? 50
                                : 100;
                    });
                }
            }

            y += 90f;
            y += DrawPrecisionSlider(
                "Position X",
                config.HudXPercent,
                0,
                100,
                1,
                "%",
                "numeric_hudX",
                y,
                width,
                value => UpdateConfiguration(c => c.HudXPercent = value)
            );
            y += DrawPrecisionSlider(
                "Position Y",
                config.HudYPercent,
                0,
                100,
                1,
                "%",
                "numeric_hudY",
                y,
                width,
                value => UpdateConfiguration(c => c.HudYPercent = value)
            );
            y += DrawPrecisionSlider(
                "Breite",
                config.HudWidthPercent,
                15,
                80,
                1,
                "%",
                "numeric_hudWidth",
                y,
                width,
                value => UpdateConfiguration(c => c.HudWidthPercent = value)
            );
            y += DrawPrecisionSlider(
                "Hoehe",
                config.HudHeightPercent,
                10,
                80,
                1,
                "%",
                "numeric_hudHeight",
                y,
                width,
                value => UpdateConfiguration(c => c.HudHeightPercent = value)
            );
            y += DrawPrecisionSlider(
                "Schriftgroesse",
                config.HudFontSize,
                10,
                28,
                1,
                "px",
                "numeric_hudFontSize",
                y,
                width,
                value => UpdateConfiguration(c => c.HudFontSize = value)
            );
            y += DrawPrecisionSlider(
                "Hintergrunddeckkraft",
                config.HudBackgroundOpacity,
                0,
                100,
                1,
                "%",
                "numeric_hudOpacity",
                y,
                width,
                value => UpdateConfiguration(c => c.HudBackgroundOpacity = value)
            );
            y += DrawPrecisionSlider(
                "Maximale Nachrichten",
                config.MaxMessages,
                1,
                20,
                1,
                "",
                "numeric_maxMessages",
                y,
                width,
                value => UpdateConfiguration(c => c.MaxMessages = value)
            );

            GUI.Label(new Rect(8f, y, width, 24f), "Anzeigedauer");
            int durationIndex = GetDurationIndex(config.MessageLifetimeSeconds);
            string[] durationNames =
            {
                "10 Sekunden", "30 Sekunden", "60 Sekunden",
                "120 Sekunden", "Dauerhaft"
            };
            int durationColumns = width >= 600f
                ? 3
                : width >= 420f
                    ? 2
                    : 1;
            int durationRows = (durationNames.Length + durationColumns - 1) /
                durationColumns;
            float durationGridHeight = durationRows * 28f;
            int nextDuration = GUI.SelectionGrid(
                new Rect(8f, y + 24f, width, durationGridHeight),
                durationIndex,
                durationNames,
                durationColumns
            );
            if (nextDuration != durationIndex &&
                nextDuration >= 0 &&
                nextDuration < durationNames.Length)
            {
                int[] values = { 10, 30, 60, 120, 0 };
                UpdateConfiguration(c =>
                    c.MessageLifetimeSeconds = values[nextDuration]);
            }

            y += 24f + durationGridHeight + 8f;
            DrawToggle(
                "Zeilenumbruch",
                config.HudWordWrap,
                y,
                width,
                value => UpdateConfiguration(c => c.HudWordWrap = value)
            );
            y += 28f;
            DrawToggle(
                "Farbige Benutzernamen",
                config.ColoredUsernames,
                y,
                width,
                value => UpdateConfiguration(c => c.ColoredUsernames = value)
            );
            y += 28f;
            DrawToggle(
                "Kanalnamen anzeigen",
                config.ShowChannelNames,
                y,
                width,
                value => UpdateConfiguration(c => c.ShowChannelNames = value)
            );
            y += 28f;
            DrawToggle(
                "Twitch-HUD anzeigen",
                config.HudVisible,
                y,
                width,
                value => UpdateConfiguration(c => c.HudVisible = value)
            );
            y += 38f;

            GUI.Label(
                new Rect(8f, y, width, 24f),
                "Aufloesung und Skalierung"
            );
            y += 26f;
            GUI.Label(
                new Rect(8f, y, width, 22f),
                "Spielaufloesung: " + Screen.width + " x " + Screen.height +
                " (" + StreamConnectClientLogic.FormatAspectRatio(
                    Screen.width,
                    Screen.height
                ) + ")"
            );
            y += 24f;

            GUI.Label(
                new Rect(8f, y, width, 22f),
                "Vorschau-Aufloesung"
            );
            y += 22f;

            int modeColumns = GetGridColumns(width, 3);
            int modeRows = (3 + modeColumns - 1) / modeColumns;
            float modeGridHeight = modeRows * 28f;
            int nextMode = GUI.SelectionGrid(
                new Rect(8f, y, width, modeGridHeight),
                config.PreviewResolutionMode,
                PreviewModeLabels,
                modeColumns
            );
            if (nextMode != config.PreviewResolutionMode &&
                nextMode >= StreamConnectClientLogic.PreviewModeAutomatic &&
                nextMode <= StreamConnectClientLogic.PreviewModeCustom)
            {
                UpdateConfiguration(c => c.PreviewResolutionMode = nextMode);
            }
            y += modeGridHeight + 8f;

            if (config.PreviewResolutionMode ==
                StreamConnectClientLogic.PreviewModePreset)
            {
                GUI.Label(
                    new Rect(8f, y, width, 22f),
                    "Standardaufloesungen (nur fuer die Vorschau)"
                );
                y += 22f;
                int presetColumns = GetGridColumns(
                    width,
                    StandardPreviewResolutionLabels.Length
                );
                int presetRows =
                    (StandardPreviewResolutionLabels.Length +
                     presetColumns - 1) / presetColumns;
                float presetGridHeight = presetRows * 28f;
                int nextPreset = GUI.SelectionGrid(
                    new Rect(8f, y, width, presetGridHeight),
                    config.PreviewResolutionPresetIndex,
                    StandardPreviewResolutionLabels,
                    presetColumns
                );
                if (nextPreset != config.PreviewResolutionPresetIndex &&
                    nextPreset >= 0 &&
                    nextPreset <
                        StandardPreviewResolutionLabels.Length)
                {
                    UpdateConfiguration(
                        c => c.PreviewResolutionPresetIndex = nextPreset
                    );
                }
                y += presetGridHeight + 8f;
            }
            else if (config.PreviewResolutionMode ==
                StreamConnectClientLogic.PreviewModeCustom)
            {
                GUI.Label(
                    new Rect(8f, y, width, 22f),
                    "Benutzerdefiniert (ausschliesslich Vorschau)"
                );
                y += 22f;
                y += DrawNumericField(
                    "Breite (1-16384)",
                    config.PreviewCustomWidth,
                    1,
                    StreamConnectClientLogic.MaximumPreviewDimension,
                    1,
                    "numeric_previewWidth",
                    y,
                    width,
                    value => UpdateConfiguration(
                        c => c.PreviewCustomWidth = value
                    )
                );
                y += DrawNumericField(
                    "Hoehe (1-16384)",
                    config.PreviewCustomHeight,
                    1,
                    StreamConnectClientLogic.MaximumPreviewDimension,
                    1,
                    "numeric_previewHeight",
                    y,
                    width,
                    value => UpdateConfiguration(
                        c => c.PreviewCustomHeight = value
                    )
                );
            }

            previewResolution = GetPreviewResolution(config);
            GUI.Label(
                new Rect(8f, y, width, 22f),
                "Vorschau: " + previewResolution.Width + " x " +
                previewResolution.Height + " (" +
                StreamConnectClientLogic.FormatAspectRatio(
                    previewResolution.Width,
                    previewResolution.Height
                ) + ")"
            );
            y += 28f;
            y += DrawPrecisionSlider(
                "UI-Skalierung",
                config.UiScalePercent,
                StreamConnectClientLogic.MinimumUiScalePercent,
                StreamConnectClientLogic.MaximumUiScalePercent,
                StreamConnectClientLogic.UiScaleStepPercent,
                "%",
                "numeric_uiScale",
                y,
                width,
                value => UpdateConfiguration(c => c.UiScalePercent = value)
            );
            GUI.Label(
                new Rect(8f, y, width, 42f),
                "Wirkt unabhaengig von der HUD-Schriftgroesse. Bei kleinen " +
                "Aufloesungen wird die tatsaechliche Menueskalierung begrenzt."
            );
            y += 46f;

            if (GUI.Button(
                new Rect(8f, y, width, 30f),
                "Darstellungsstandards wiederherstellen"))
            {
                RequestReset(ResetTarget.Hud);
            }

            GUI.EndScrollView();
        }

        private void DrawFilters(Rect viewport)
        {
            StreamConnectConfig config = GetConfiguration();
            if (config == null)
                return;

            float contentHeight = 700f;
            BeginPageScroll(viewport, contentHeight);
            float width = viewport.width - 42f;
            float y = 4f;

            DrawToggle(
                "Befehle ausblenden",
                config.HideCommands,
                y,
                width,
                value => UpdateConfiguration(c => c.HideCommands = value)
            );
            y += 32f;
            DrawListEditor(
                "Befehls-Praefixe (eine pro Zeile)",
                config.CommandPrefixes,
                y,
                width,
                "commandPrefixes",
                values => UpdateConfiguration(c => c.CommandPrefixes = values)
            );
            y += 92f;

            DrawToggle(
                "Vordefinierte Bot-Konten ausblenden",
                config.HideKnownBots,
                y,
                width,
                value => UpdateConfiguration(c => c.HideKnownBots = value)
            );
            y += 28f;
            GUI.Label(
                new Rect(8f, y, width, 24f),
                "Vordefiniert: nightbot, streamelements, moobot"
            );
            y += 32f;

            DrawListEditor(
                "Benutzer-Blacklist (eine pro Zeile)",
                config.BlockedUsers,
                y,
                width,
                "blockedUsers",
                values => UpdateConfiguration(c => c.BlockedUsers = values)
            );
            y += 92f;

            DrawListEditor(
                "Auszublendende Woerter und Phrasen (eine pro Zeile)",
                config.BlockedTerms,
                y,
                width,
                "blockedTerms",
                values => UpdateConfiguration(c => c.BlockedTerms = values)
            );
            y += 92f;

            DrawToggle(
                "Nur vollstaendige Woerter/Phrasen abgleichen",
                config.MatchWholeWords,
                y,
                width,
                value => UpdateConfiguration(c => c.MatchWholeWords = value)
            );
            y += 30f;
            GUI.Label(
                new Rect(8f, y, width, 44f),
                "Aus: Wortbestandteile abgleichen. Benutzer-, Befehls- und " +
                "Wortfilter sind ohne Beachtung der Gross-/Kleinschreibung."
            );
            y += 48f;

            if (GUI.Button(
                new Rect(8f, y, width, 30f),
                "Filterstandards wiederherstellen"))
            {
                RequestReset(ResetTarget.Filters);
            }

            GUI.EndScrollView();
        }

        private void DiscardPairingView()
        {
            DiscardCreatorStatus();
            _discardPairingResult = true;

            _pairingResult = null;
            _pairingCopied = false;

            _pairingStatus =
                "Noch kein Kopplungscode erstellt.";

            if (_pairingCancellation != null)
                _pairingCancellation.Cancel();
        }

        private bool CreatorViewActive
        {
            get
            {
                return _open &&
                    _tab == CreatorTabIndex &&
                    _pendingReset == ResetTarget.None;
            }
        }

        private bool CreatorLinked
        {
            get
            {
                return _creatorStatus != null &&
                    _creatorStatus.Known &&
                    _creatorStatus.Linked;
            }
        }

        private bool CanRefreshCreatorStatus()
        {
            return CreatorViewActive &&
                _gateway != null &&
                _gateway.CanRequestDevicePairing &&
                !string.IsNullOrEmpty(_gateway.DeviceReference) &&
                _creatorStatusTask == null &&
                _pairingTask == null &&
                Time.realtimeSinceStartup >=
                    _nextCreatorRequestAllowedAt;
        }

        private void BeginCreatorStatusRequest()
        {
            if (!CanRefreshCreatorStatus())
                return;

            _discardCreatorStatus = false;

            float now = Time.realtimeSinceStartup;

            // Limit both manual and automatic requests.
            // Twelve seconds between starts leaves headroom
            // under the six-requests-per-minute device limit.
            _nextCreatorRequestAllowedAt = now + 12f;
            _nextCreatorPollAt = now + 15f;

            string currentCode =
                _pairingResult != null &&
                _pairingResult.HasCode
                    ? _pairingResult.Code
                    : null;

            _creatorStatusCancellation =
                new CancellationTokenSource();

            _creatorStatusTask =
                _gateway.RequestCreatorStatusAsync(
                    currentCode,
                    _creatorStatusCancellation.Token
                );
        }

        private void UpdateCreatorStatus()
        {
            if (
                _creatorStatusTask != null &&
                _creatorStatusTask.IsCompleted
            )
            {
                StreamConnectCreatorStatus result;

                try
                {
                    result = _creatorStatusTask
                        .GetAwaiter()
                        .GetResult();
                }
                catch
                {
                    result = StreamConnectCreatorStatus.Unknown(
                        "Live-Status konnte nicht abgerufen werden."
                    );
                }
                finally
                {
                    _creatorStatusTask = null;

                    if (_creatorStatusCancellation != null)
                    {
                        _creatorStatusCancellation.Dispose();
                        _creatorStatusCancellation = null;
                    }
                }

                if (result.Backoff)
                {
                    float retryAt =
                        Time.realtimeSinceStartup + 65f;

                    _nextCreatorRequestAllowedAt = retryAt;
                    _nextCreatorPollAt = retryAt;
                }

                if (
                    !_discardCreatorStatus &&
                    CreatorViewActive &&
                    _gateway != null
                )
                {
                    _creatorStatus = result;

                    if (result.Known && result.Linked)
                    {
                        _pairingResult = null;
                        _pairingCopied = false;
                        _pairingStatus =
                            "Creator-Kopplung bestaetigt.";
                    }
                    else if (
                        result.Known &&
                        _pairingResult != null &&
                        !result.CodeActive
                    )
                    {
                        _pairingResult = null;
                        _pairingCopied = false;
                        _pairingStatus =
                            "Kopplungscode nicht mehr gueltig.";
                    }

                    // Unknown status is not equivalent to
                    // an unlinked or invalidated device.
                }
            }

            if (
                CreatorViewActive &&
                Time.realtimeSinceStartup >=
                    _nextCreatorPollAt
            )
            {
                BeginCreatorStatusRequest();
            }
        }

        private void DiscardCreatorStatus()
        {
            _discardCreatorStatus = true;
            _creatorStatus = null;

            // Preserve rate-limit timing across menu reopen.
            _nextCreatorPollAt =
                _nextCreatorRequestAllowedAt;

            if (_creatorStatusCancellation != null)
                _creatorStatusCancellation.Cancel();
        }

        private void DisposeCreatorStatusTask()
        {
            var task = _creatorStatusTask;
            var cancellation =
                _creatorStatusCancellation;

            _creatorStatusTask = null;
            _creatorStatusCancellation = null;

            if (task != null && cancellation != null)
            {
                _ = task.ContinueWith(
                    completed =>
                    {
                        if (completed.IsFaulted)
                            _ = completed.Exception;

                        cancellation.Dispose();
                    },
                    TaskScheduler.Default
                );
            }
            else if (cancellation != null)
            {
                cancellation.Dispose();
            }
        }

        private string GetCreatorLiveStatusText()
        {
            if (_creatorStatus == null)
            {
                return _creatorStatusTask != null
                    ? "Creator-Status wird geprueft ..."
                    : "Creator-Status noch nicht bestaetigt.";
            }

            if (!_creatorStatus.Known)
            {
                return "Status unbekannt: " +
                    _creatorStatus.Message;
            }

            string result = _creatorStatus.Linked
                ? "Erfolgreich gekoppelt\nGeraet: " +
                    _creatorStatus.Name
                : _creatorStatus.Message;

            if (_creatorStatusTask != null)
                result += "\nStatus wird aktualisiert ...";

            return result;
        }

        private void BeginPairingRequest()
        {
            if (
                !_open ||
                _tab != CreatorTabIndex ||
                _pairingTask != null ||
                _creatorStatusTask != null ||
                CreatorLinked ||
                _gateway == null ||
                !_gateway.CanRequestDevicePairing
            )
            {
                return;
            }

            _pairingResult = null;
            _pairingCopied = false;
            _discardPairingResult = false;
            _creatorStatus = null;

            _pairingStatus =
                "Kopplungscode wird angefordert ...";

            _pairingCancellation =
                new CancellationTokenSource();

            _pairingTask = _gateway.RequestDevicePairingAsync(
                _pairingCancellation.Token
            );
        }

        private void UpdatePairingRequest()
        {
            if (
                _pairingTask != null &&
                _pairingTask.IsCompleted
            )
            {
                StreamConnectPairingResult result = null;

                try
                {
                    // Only read an already completed task.
                    // This does not block the Unity main thread.
                    result = _pairingTask
                        .GetAwaiter()
                        .GetResult();
                }
                catch
                {
                    result = new StreamConnectPairingResult(
                        "Kopplungsanfrage fehlgeschlagen."
                    );
                }
                finally
                {
                    _pairingTask = null;

                    if (_pairingCancellation != null)
                    {
                        _pairingCancellation.Dispose();
                        _pairingCancellation = null;
                    }
                }

                if (
                    !_discardPairingResult &&
                    _open &&
                    _tab == CreatorTabIndex &&
                    _gateway != null
                )
                {
                    _pairingStatus = result.Message;

                    _pairingResult =
                        result.HasCode
                            ? result
                            : null;

                    // Refresh as soon as the existing request
                    // interval permits it.
                    _nextCreatorPollAt =
                        _nextCreatorRequestAllowedAt;
                }
            }

            if (
                _pairingResult != null &&
                !_pairingResult.HasCode
            )
            {
                _pairingResult = null;
                _pairingCopied = false;

                _pairingStatus =
                    "Kopplungscode abgelaufen. Erstelle einen neuen Code.";
            }
        }

        private void CopyPairingCode()
        {
            if (
                !_open ||
                _tab != CreatorTabIndex ||
                _pairingResult == null ||
                !_pairingResult.HasCode
            )
            {
                return;
            }

            try
            {
                // Unity clipboard access stays on the main thread.
                // No code is printed to the game or log.
                GUIUtility.systemCopyBuffer =
                    _pairingResult.Code;

                _pairingCopied = true;

                _pairingStatus =
                    "Kopplungscode in die Zwischenablage kopiert.";
            }
            catch
            {
                _pairingCopied = false;

                _pairingStatus =
                    "Kopieren fehlgeschlagen.";
            }
        }

        private string GetPairingStatusText()
        {
            if (
                _pairingTask != null &&
                _discardPairingResult
            )
            {
                return
                    "Die vorherige Anfrage wird beendet.";
            }

            if (
                _pairingResult == null ||
                !_pairingResult.HasCode
            )
            {
                return _pairingStatus;
            }

            long remainingMs = Math.Max(
                0L,
                _pairingResult.ExpiresAt -
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            );

            int remainingSeconds = (int)Math.Ceiling(
                remainingMs / 1000d
            );

            TimeSpan remaining = TimeSpan.FromSeconds(
                remainingSeconds
            );

            string countdown = string.Format(
                CultureInfo.InvariantCulture,
                "{0:00}:{1:00}",
                (int)remaining.TotalMinutes,
                remaining.Seconds
            );

            return
                (_pairingCopied
                    ? "Code kopiert"
                    : "Code verfuegbar") +
                " | Noch " +
                countdown +
                " gueltig";
        }

        private void DrawCreator(Rect viewport)
        {
            float width = Mathf.Max(
                80f,
                viewport.width - 42f
            );

            var wrapped = new GUIStyle(
                GUI.skin.label
            );

            wrapped.wordWrap = true;

            const string introduction =
                "Verbinde diese Spielinstallation freiwillig mit deinem Creator-Konto. Die Verwaltung erfolgt im Creator-Dashboard. Die unabhaengige HUD-Nutzung bleibt erhalten.";

            const string warning =
                "Streamer-Schutz: Der Kopplungscode wird nicht im Spiel angezeigt oder protokolliert. Zeige ihn auch im Browser nicht im Livestream. Die Zwischenablage und deren Verlauf koennen den Code enthalten.";

            const string instructions =
                "1. Kopplungscode erstellen. 2. Code kopieren. 3. Creator-Dashboard oeffnen. 4. Unter Meine Geraete den Code einfuegen und einen Namen vergeben.";

            string status = GetPairingStatusText();

            string liveStatus =
                GetCreatorLiveStatusText();

            var liveStyle = new GUIStyle(wrapped);
            liveStyle.richText = false;

            float liveStatusHeight = Mathf.Max(
                48f,
                liveStyle.CalcHeight(
                    new GUIContent(liveStatus),
                    width
                )
            );

            float introductionHeight = Mathf.Max(
                48f,
                wrapped.CalcHeight(
                    new GUIContent(introduction),
                    width
                )
            );

            float statusHeight = Mathf.Max(
                28f,
                wrapped.CalcHeight(
                    new GUIContent(status),
                    width
                )
            );

            float warningHeight = Mathf.Max(
                48f,
                wrapped.CalcHeight(
                    new GUIContent(warning),
                    width
                )
            );

            float instructionsHeight = Mathf.Max(
                48f,
                wrapped.CalcHeight(
                    new GUIContent(instructions),
                    width
                )
            );

            float contentHeight =
                290f +
                liveStatusHeight +
                introductionHeight +
                statusHeight +
                warningHeight +
                instructionsHeight;

            BeginPageScroll(
                viewport,
                contentHeight
            );

            float y = 8f;

            GUI.Label(
                new Rect(8f, y, width, 28f),
                "Creator-Konto verknuepfen"
            );

            y += 34f;

            GUI.Label(
                new Rect(
                    8f,
                    y,
                    width,
                    introductionHeight
                ),
                introduction,
                wrapped
            );

            y += introductionHeight + 12f;

            GUI.Label(
                new Rect(
                    8f,
                    y,
                    width,
                    liveStatusHeight
                ),
                liveStatus,
                liveStyle
            );

            y += liveStatusHeight + 8f;

            bool refreshPreviousEnabled = GUI.enabled;

            try
            {
                GUI.enabled =
                    refreshPreviousEnabled &&
                    CanRefreshCreatorStatus();

                if (GUI.Button(
                    new Rect(8f, y, width, 34f),
                    "Creator-Status aktualisieren"))
                {
                    BeginCreatorStatusRequest();
                }
            }
            finally
            {
                GUI.enabled = refreshPreviousEnabled;
            }

            y += 44f;

            GUI.Label(
                new Rect(
                    8f,
                    y,
                    width,
                    statusHeight
                ),
                status,
                wrapped
            );

            y += statusHeight + 10f;

            bool previousEnabled = GUI.enabled;

            try
            {
                GUI.enabled =
                    previousEnabled &&
                    _pairingTask == null &&
                    _creatorStatusTask == null &&
                    !CreatorLinked &&
                    _gateway != null &&
                    _gateway.CanRequestDevicePairing;

                if (GUI.Button(
                    new Rect(8f, y, width, 34f),
                    "Kopplungscode erstellen"))
                {
                    BeginPairingRequest();
                }

                y += 42f;

                GUI.enabled =
                    previousEnabled &&
                    !CreatorLinked &&
                    _pairingResult != null &&
                    _pairingResult.HasCode;

                if (GUI.Button(
                    new Rect(8f, y, width, 34f),
                    "Kopplungscode kopieren"))
                {
                    CopyPairingCode();
                }

                y += 42f;

                string dashboardUrl =
                    _gateway == null
                        ? null
                        : _gateway.GetPairingDashboardUrl();

                GUI.enabled =
                    previousEnabled &&
                    !string.IsNullOrEmpty(dashboardUrl);

                if (GUI.Button(
                    new Rect(8f, y, width, 34f),
                    "Creator-Dashboard oeffnen"))
                {
                    Application.OpenURL(dashboardUrl);
                }

                y += 48f;
            }
            finally
            {
                GUI.enabled = previousEnabled;
            }

            GUI.Label(
                new Rect(
                    8f,
                    y,
                    width,
                    instructionsHeight
                ),
                instructions,
                wrapped
            );

            y += instructionsHeight + 14f;

            GUI.Label(
                new Rect(
                    8f,
                    y,
                    width,
                    warningHeight
                ),
                warning,
                wrapped
            );

            GUI.EndScrollView();
        }

        private void DrawConnection(Rect viewport)
        {
            float contentHeight = 310f + 114f;
            BeginPageScroll(viewport, contentHeight);
            float width = viewport.width - 42f;

            string reference = _gateway == null
                ? ""
                : _gateway.DeviceReference;

            bool hasReference =
                !string.IsNullOrEmpty(reference);

            string betaStatus = _gateway == null
                ? "Nicht verfuegbar"
                : _gateway.IsBetaAccessPending
                    ? "Freigabe ausstehend"
                    : _gateway.IsAuthorizationRejected
                        ? "Geraet abgelehnt"
                        : _gateway.IsReady
                            ? "Zugang bestaetigt"
                            : "Noch nicht bestaetigt";

            GUI.Label(
                new Rect(8f, 8f, width, 28f),
                "Beta-Zulassung: " + betaStatus
            );

            GUI.Label(
                new Rect(8f, 42f, width, 28f),
                "Geraetereferenz: " +
                    (hasReference ? reference : "Noch nicht registriert")
            );

            bool previousEnabled = GUI.enabled;
            GUI.enabled = previousEnabled && hasReference;

            if (GUI.Button(
                new Rect(8f, 76f, width, 30f),
                "Geraetereferenz kopieren"))
            {
                GUIUtility.systemCopyBuffer = reference;
            }

            GUI.enabled = previousEnabled;

            string status = _gateway == null
                ? "Nicht verfuegbar"
                : _gateway.ConnectionStatus;

            string authentication = _gateway == null
                ? "Nicht verfuegbar"
                : _gateway.IsAuthorizationRejected
                    ? "Abgelehnt"
                    : _gateway.IsReady
                        ? "Authentifiziert"
                        : "Ausstehend";

            GUI.Label(
                new Rect(8f, 8f + 114f, width, 28f),
                "Gateway-Status: " + status
            );
            GUI.Label(
                new Rect(8f, 42f + 114f, width, 28f),
                "Geraeteauthentifizierung: " + authentication
            );
            GUI.Label(
                new Rect(8f, 76f + 114f, width, 28f),
                "Client-Version: " + GetClientVersion()
            );

            bool enabled = GUI.enabled;
            GUI.enabled = _gateway != null &&
                !_gateway.IsAuthorizationRejected;
            if (GUI.Button(
                new Rect(8f, 116f + 114f, width, 34f),
                (_gateway != null && _gateway.IsBetaAccessPending)
                    ? "Freigabe erneut pruefen"
                    : "Neu verbinden"))
            {
                _gateway.RequestReconnect();
            }
            GUI.enabled = enabled;

            GUI.Label(
                new Rect(8f, 166f + 114f, width, 28f),
                "Twitch-Integration"
            );
            if (GUI.Button(
                new Rect(8f, 198f + 114f, width, 34f),
                "Mit Twitch verbinden"))
            {
                Application.OpenURL(TwitchConnectUrl);
            }
            if (GUI.Button(
                new Rect(8f, 240f + 114f, width, 34f),
                "Creator-Dashboard oeffnen"))
            {
                Application.OpenURL(CreatorDashboardUrl);
            }

            GUI.EndScrollView();
        }

        private void DrawPreview(
            Rect preview,
            StreamConnectConfig config,
            StreamConnectResolution resolution)
        {
            float innerWidth = Mathf.Max(0f, preview.width - 16f);
            float innerHeight = Mathf.Max(0f, preview.height - 28f);
            StreamConnectHudBounds canvas =
                StreamConnectClientLogic.FitPreviewCanvas(
                    preview.x + 8f,
                    preview.y + 22f,
                    innerWidth,
                    innerHeight,
                    resolution.Width,
                    resolution.Height
                );
            if (canvas.Width <= 0f || canvas.Height <= 0f)
                return;

            GUI.Box(
                new Rect(canvas.X, canvas.Y, canvas.Width, canvas.Height),
                ""
            );
            StreamConnectHudBounds bounds =
                StreamConnectClientLogic.CalculateHudBounds(
                    canvas.Width,
                    canvas.Height,
                    config.HudXPercent,
                    config.HudYPercent,
                    config.HudWidthPercent,
                    config.HudHeightPercent
                );

            Rect sample = new Rect(
                canvas.X + bounds.X,
                canvas.Y + bounds.Y,
                bounds.Width,
                bounds.Height
            );
            Color previous = GUI.color;
            GUI.color = new Color(
                previous.r,
                previous.g,
                previous.b,
                config.HudBackgroundOpacity / 100f
            );
            GUI.Box(sample, "");
            GUI.color = previous;

            GUIStyle previewStyle = new GUIStyle(GUI.skin.label);
            previewStyle.fontSize = config.HudFontSize;
            previewStyle.wordWrap = config.HudWordWrap;
            previewStyle.richText = true;
            string previewText = config.ShowChannelNames
                ? "[Kanal] Creator: Beispielnachricht"
                : "Creator: Beispielnachricht";
            if (config.ColoredUsernames)
                previewText = previewText.Replace(
                    "Creator",
                    "<color=#4ECDC4>Creator</color>"
                );

            GUI.Label(
                new Rect(
                    sample.x + 4f,
                    sample.y + 4f,
                    Mathf.Max(0f, sample.width - 8f),
                    Mathf.Max(0f, sample.height - 8f)
                ),
                previewText,
                previewStyle
            );
        }

        private float DrawPrecisionSlider(
            string label,
            int value,
            int minimum,
            int maximum,
            int step,
            string suffix,
            string controlName,
            float y,
            float width,
            Action<int> changed)
        {
            const float labelHeight = 22f;
            const float controlTopOffset = 24f;
            const float controlHeight = 24f;
            const float bottomSpacing = 6f;

            GUI.Label(new Rect(8f, y, width, labelHeight), label);

            float buttonWidth = width < 220f ? 25f : 32f;
            float fieldWidth = Mathf.Min(
                86f,
                Mathf.Max(54f, width * 0.22f)
            );
            float controlY = y + controlTopOffset;
            float minusX = 8f;
            float fieldX = minusX + buttonWidth + 4f;
            float unitWidth = string.IsNullOrEmpty(suffix)
                ? 0f
                : GUI.skin.label.CalcSize(new GUIContent(suffix)).x;
            float unitGap = unitWidth > 0f ? 4f : 0f;
            float unitX = fieldX + fieldWidth + unitGap;
            float plusX = unitX + unitWidth + 4f;
            float sliderX = plusX + buttonWidth + 8f;
            float sliderWidth = Mathf.Max(
                16f,
                width - (sliderX - 8f)
            );

            if (GUI.Button(
                new Rect(minusX, controlY, buttonWidth, 24f),
                "-"
            ))
            {
                int next = Mathf.Clamp(value - step, minimum, maximum);
                _numericDrafts[controlName] =
                    next.ToString(CultureInfo.InvariantCulture);
                _numericValidationMessage = null;
                GUI.FocusControl(null);
                changed(next);
            }

            SynchronizeNumericDraft(controlName, value);
            string draft = GetNumericDraft(controlName, value);
            GUI.SetNextControlName(controlName);
            string enteredDraft = GUI.TextField(
                new Rect(fieldX, controlY, fieldWidth, 24f),
                draft
            );
            string nextDraft = FilterNumericInput(enteredDraft);
            if (!string.Equals(
                    enteredDraft,
                    nextDraft,
                    StringComparison.Ordinal))
            {
                SetNumericDraft(controlName, nextDraft);
                GUI.FocusControl(null);
            }

            if (!string.IsNullOrEmpty(suffix))
            {
                GUI.Label(
                    new Rect(unitX, controlY, unitWidth, controlHeight),
                    suffix
                );
            }

            if (!string.Equals(nextDraft, draft, StringComparison.Ordinal))
            {
                SetNumericDraft(controlName, nextDraft);
                ApplyNumericDraft(
                    controlName,
                    nextDraft,
                    value,
                    minimum,
                    maximum,
                    step,
                    changed
                );
            }

            if (GUI.Button(
                new Rect(plusX, controlY, buttonWidth, 24f),
                "+"
            ))
            {
                int next = Mathf.Clamp(value + step, minimum, maximum);
                _numericDrafts[controlName] =
                    next.ToString(CultureInfo.InvariantCulture);
                _numericValidationMessage = null;
                GUI.FocusControl(null);
                changed(next);
            }

            float sliderValue = GUI.HorizontalSlider(
                new Rect(sliderX, controlY + 3f, sliderWidth, 18f),
                value,
                minimum,
                maximum
            );
            int rounded = minimum + Mathf.RoundToInt(
                (Mathf.Clamp(sliderValue, minimum, maximum) - minimum) / step
            ) * step;
            rounded = Mathf.Clamp(rounded, minimum, maximum);
            if (rounded != value)
            {
                _numericDrafts[controlName] =
                    rounded.ToString(CultureInfo.InvariantCulture);
                _numericValidationMessage = null;
                GUI.FocusControl(null);
                changed(rounded);
            }

            return Mathf.Max(
                labelHeight,
                controlTopOffset + controlHeight
            ) + bottomSpacing;
        }

        private float DrawNumericField(
            string label,
            int value,
            int minimum,
            int maximum,
            int step,
            string controlName,
            float y,
            float width,
            Action<int> changed)
        {
            const float labelHeight = 22f;
            const float controlTopOffset = 24f;
            const float controlHeight = 24f;
            const float bottomSpacing = 6f;

            GUI.Label(new Rect(8f, y, width, labelHeight), label);
            float controlY = y + controlTopOffset;
            float buttonWidth = width < 180f ? 25f : 32f;
            float fieldWidth = Mathf.Max(
                48f,
                width - buttonWidth * 2f - 16f
            );

            if (GUI.Button(
                new Rect(8f, controlY, buttonWidth, 24f),
                "-"
            ))
            {
                int next = Mathf.Clamp(value - step, minimum, maximum);
                _numericDrafts[controlName] =
                    next.ToString(CultureInfo.InvariantCulture);
                _numericValidationMessage = null;
                GUI.FocusControl(null);
                changed(next);
            }

            SynchronizeNumericDraft(controlName, value);
            string draft = GetNumericDraft(controlName, value);
            GUI.SetNextControlName(controlName);
            string enteredDraft = GUI.TextField(
                new Rect(
                    12f + buttonWidth,
                    controlY,
                    fieldWidth,
                    24f
                ),
                draft
            );
            string nextDraft = FilterNumericInput(enteredDraft);
            if (!string.Equals(
                    enteredDraft,
                    nextDraft,
                    StringComparison.Ordinal))
            {
                SetNumericDraft(controlName, nextDraft);
                GUI.FocusControl(null);
            }

            if (!string.Equals(nextDraft, draft, StringComparison.Ordinal))
            {
                SetNumericDraft(controlName, nextDraft);
                ApplyNumericDraft(
                    controlName,
                    nextDraft,
                    value,
                    minimum,
                    maximum,
                    step,
                    changed
                );
            }

            if (GUI.Button(
                new Rect(
                    16f + buttonWidth + fieldWidth,
                    controlY,
                    buttonWidth,
                    24f
                ),
                "+"
            ))
            {
                int next = Mathf.Clamp(value + step, minimum, maximum);
                _numericDrafts[controlName] =
                    next.ToString(CultureInfo.InvariantCulture);
                _numericValidationMessage = null;
                GUI.FocusControl(null);
                changed(next);
            }

            return Mathf.Max(
                labelHeight,
                controlTopOffset + controlHeight
            ) + bottomSpacing;
        }

        private static string FilterNumericInput(string value)
        {
            if (string.IsNullOrEmpty(value))
                return value ?? string.Empty;

            char[] digits = new char[value.Length];
            int count = 0;
            for (int i = 0; i < value.Length; i++)
            {
                char character = value[i];
                if (character >= '0' && character <= '9')
                    digits[count++] = character;
            }

            return count == value.Length
                ? value
                : new string(digits, 0, count);
        }

        private void ApplyNumericDraft(
            string controlName,
            string draft,
            int currentValue,
            int minimum,
            int maximum,
            int step,
            Action<int> changed)
        {
            int parsed;
            if (!StreamConnectClientLogic.TryParseBoundedInteger(
                    draft,
                    minimum,
                    maximum,
                    step,
                    out parsed))
            {
                _numericValidationMessage =
                    "Ungueltiger Wert fuer " + controlName + " (" +
                    minimum + "-" + maximum + ").";
                return;
            }

            _numericValidationMessage = null;
            if (parsed != currentValue)
                changed(parsed);
        }

        private void SynchronizeNumericDraft(string controlName, int value)
        {
            if (!string.Equals(
                    GUI.GetNameOfFocusedControl(),
                    controlName,
                    StringComparison.Ordinal))
            {
                _numericDrafts[controlName] = value.ToString(
                    CultureInfo.InvariantCulture
                );
                string invalidPrefix =
                    "Ungueltiger Wert fuer " + controlName + " (";
                if (_numericValidationMessage != null &&
                    _numericValidationMessage.StartsWith(
                        invalidPrefix,
                        StringComparison.Ordinal
                    ))
                {
                    _numericValidationMessage = null;
                }
            }
        }

        private string GetNumericDraft(string controlName, int value)
        {
            string draft;
            if (_numericDrafts.TryGetValue(controlName, out draft))
                return draft;

            draft = value.ToString(CultureInfo.InvariantCulture);
            _numericDrafts.Add(controlName, draft);
            return draft;
        }

        private void SetNumericDraft(string controlName, string value)
        {
            _numericDrafts[controlName] = value;
        }

        private void ClearNumericDrafts()
        {
            _numericDrafts.Clear();
            _numericValidationMessage = null;
        }

        private static StreamConnectResolution GetPreviewResolution(
            StreamConnectConfig config)
        {
            switch (config.PreviewResolutionMode)
            {
                case StreamConnectClientLogic.PreviewModePreset:
                    return StreamConnectClientLogic
                        .StandardPreviewResolutions[
                            config.PreviewResolutionPresetIndex
                        ];
                case StreamConnectClientLogic.PreviewModeCustom:
                    return new StreamConnectResolution(
                        config.PreviewCustomWidth,
                        config.PreviewCustomHeight
                    );
                default:
                    return new StreamConnectResolution(
                        Mathf.Max(1, Screen.width),
                        Mathf.Max(1, Screen.height)
                    );
            }
        }

        private static string[] CreateStandardPreviewResolutionLabels()
        {
            StreamConnectResolution[] resolutions =
                StreamConnectClientLogic.StandardPreviewResolutions;
            var labels = new string[resolutions.Length];
            for (int i = 0; i < resolutions.Length; i++)
            {
                labels[i] = resolutions[i].Width + " x " +
                    resolutions[i].Height;
            }

            return labels;
        }

        private static int GetGridColumns(float width, int itemCount)
        {
            int requestedColumns = width >= 600f
                ? 3
                : width >= 420f
                    ? 2
                    : 1;
            return Mathf.Max(1, Mathf.Min(itemCount, requestedColumns));
        }

        private void DrawToggle(
            string label,
            bool value,
            float y,
            float width,
            Action<bool> changed)
        {
            bool next = GUI.Toggle(
                new Rect(8f, y, width, 26f),
                value,
                label
            );

            if (next != value)
                changed(next);
        }

        private void DrawListEditor(
            string label,
            string[] values,
            float y,
            float width,
            string controlName,
            Action<string[]> changed)
        {
            GUI.Label(new Rect(8f, y, width, 22f), label);

            string configuredText = string.Join(
                Environment.NewLine,
                values ?? new string[0]
            );
            string original = GetTextDraft(controlName, configuredText);
            GUI.SetNextControlName(controlName);
            string next = GUI.TextArea(
                new Rect(8f, y + 22f, width, 62f),
                original
            );

            if (!string.Equals(next, original, StringComparison.Ordinal))
            {
                SetTextDraft(controlName, next);
                string[] parsed = ParseLines(next);
                if (!EntriesEqual(values, parsed))
                    changed(parsed);
            }
        }

        private void BeginPageScroll(Rect viewport, float contentHeight)
        {
            _pageScroll = GUI.BeginScrollView(
                viewport,
                _pageScroll,
                new Rect(
                    0f,
                    0f,
                    viewport.width - 20f,
                    Mathf.Max(viewport.height, contentHeight)
                )
            );
        }

        private StreamConnectConfig GetConfiguration()
        {
            return _gateway == null ? null : _gateway.Configuration;
        }

        private void UpdateConfiguration(
            Action<StreamConnectConfig> update)
        {
            if (_gateway != null)
                _gateway.UpdateConfiguration(update);
        }

        private void RequestReset(ResetTarget target)
        {
            _pendingReset = target;
            _textControlFocused = false;
            GUI.FocusControl(null);
        }

        private string GetTextDraft(string controlName, string configuredText)
        {
            string draft = GetStoredTextDraft(controlName);
            if (draft != null)
                return draft;

            SetTextDraft(controlName, configuredText);
            return configuredText;
        }

        private string GetStoredTextDraft(string controlName)
        {
            switch (controlName)
            {
                case "commandPrefixes": return _commandPrefixesDraft;
                case "blockedUsers": return _blockedUsersDraft;
                case "blockedTerms": return _blockedTermsDraft;
                default: throw new ArgumentOutOfRangeException("controlName");
            }
        }

        private void SetTextDraft(string controlName, string value)
        {
            switch (controlName)
            {
                case "commandPrefixes":
                    _commandPrefixesDraft = value;
                    break;
                case "blockedUsers":
                    _blockedUsersDraft = value;
                    break;
                case "blockedTerms":
                    _blockedTermsDraft = value;
                    break;
                default:
                    throw new ArgumentOutOfRangeException("controlName");
            }
        }

        private void ClearTextDrafts()
        {
            _commandPrefixesDraft = null;
            _blockedUsersDraft = null;
            _blockedTermsDraft = null;
        }

        private static bool EntriesEqual(string[] left, string[] right)
        {
            if (ReferenceEquals(left, right))
                return true;
            if (left == null || right == null || left.Length != right.Length)
                return false;

            for (int i = 0; i < left.Length; i++)
            {
                if (!string.Equals(left[i], right[i], StringComparison.Ordinal))
                    return false;
            }

            return true;
        }

        private static string[] ParseLines(string value)
        {
            string[] lines = (value ?? string.Empty).Split(
                new[] { '\r', '\n' },
                StringSplitOptions.RemoveEmptyEntries
            );

            var result = new System.Collections.Generic.List<string>();
            foreach (string line in lines)
            {
                string trimmed = line.Trim();
                if (trimmed.Length > 0)
                    result.Add(trimmed);
            }

            return result.ToArray();
        }

        private static int GetDurationIndex(int seconds)
        {
            switch (seconds)
            {
                case 10: return 0;
                case 30: return 1;
                case 60: return 2;
                case 120: return 3;
                default: return 4;
            }
        }

        private static string GetClientVersion()
        {
            var attribute =
                (AssemblyInformationalVersionAttribute)
                Attribute.GetCustomAttribute(
                    typeof(StreamConnectMenu).Assembly,
                    typeof(AssemblyInformationalVersionAttribute)
                );

            return attribute == null
                ? "unbekannt"
                : attribute.InformationalVersion;
        }
    }
}
