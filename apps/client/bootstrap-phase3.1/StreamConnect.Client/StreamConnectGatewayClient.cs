using System;
using System.Collections.Generic;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectGatewayClient : MonoBehaviour
    {
        private const int MaxPendingLogs = 100;
        private StreamConnectConfig _config;

        private readonly object _queueLock = new object();
        private sealed class PendingChat
        {
            public string ChannelId;
            public string ChannelName;
            public string UserLogin;
            public string UserDisplayName;
            public string Text;
        }

        private readonly Queue<PendingChat> _pendingChat =
            new Queue<PendingChat>();
        private readonly Queue<string> _pendingLogs = new Queue<string>();

        private ClientWebSocket _socket;
        private CancellationTokenSource _cancellation;
        private StreamConnectHud _hud;

        private volatile bool _connecting;
        private volatile bool _destroyed;
        private volatile bool _authorizationRejected;
        private volatile bool _betaAccessPending;
        private volatile string _deviceReference = "";

        public bool IsBetaAccessPending
        {
            get { return _betaAccessPending; }
        }

        public string DeviceReference
        {
            get { return _deviceReference; }
        }
        private volatile string _connectionStatus = "Offline";

        private int _retryAttempt;
        private float _nextReconnectAt;
        private bool _retryScheduled;

        private volatile bool _retryRequested;
        private volatile bool _sessionReady;

        private readonly SemaphoreSlim _sendLock =
            new SemaphoreSlim(1, 1);

        public string ConnectionStatus
        {
            get { return _connectionStatus; }
        }

        public bool IsReady
        {
            get { return _sessionReady; }
        }

        public bool IsAuthorizationRejected
        {
            get { return _authorizationRejected; }
        }

        internal bool CanRequestDevicePairing
        {
            get
            {
                return !_destroyed &&
                    !_authorizationRejected &&
                    _config != null &&
                    !string.IsNullOrEmpty(
                        _credentialDirectory
                    );
            }
        }

        internal string GetPairingDashboardUrl()
        {
            if (_config == null || _destroyed)
                return null;

            try
            {
                return StreamConnectDeviceAuth
                    .GetPairingDashboardUrl(
                        _config.DeviceAuthBaseUrl,
                        _config.GatewayUrl
                    );
            }
            catch
            {
                return null;
            }
        }

        internal Task<StreamConnectCreatorStatus>
            RequestCreatorStatusAsync(
                string currentCode,
                CancellationToken cancellationToken)
        {
            if (!CanRequestDevicePairing)
            {
                return Task.FromResult(
                    StreamConnectCreatorStatus.Unknown(
                        "Geraeteauthentifizierung noch nicht verfuegbar."
                    )
                );
            }

            string authBaseUrl = _config.DeviceAuthBaseUrl;
            string gatewayUrl = _config.GatewayUrl;
            string directory = _credentialDirectory;

            return Task.Run(async () =>
            {
                try
                {
                    cancellationToken.ThrowIfCancellationRequested();

                    var auth = new StreamConnectDeviceAuth(
                        authBaseUrl,
                        gatewayUrl,
                        directory
                    );

                    return await auth.RequestCreatorStatusAsync(
                        currentCode,
                        cancellationToken
                    ).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return StreamConnectCreatorStatus.Unknown(
                        cancellationToken.IsCancellationRequested
                            ? "Statusanfrage abgebrochen."
                            : "Zeitlimit der Statusanfrage erreicht."
                    );
                }
                catch
                {
                    // Do not expose response bodies, credentials
                    // or pairing codes in logs or UI.
                    return StreamConnectCreatorStatus.Unknown(
                        "Live-Status konnte nicht abgerufen werden."
                    );
                }
            });
        }

        internal Task<StreamConnectPairingResult>
            RequestDevicePairingAsync(
                CancellationToken cancellationToken)
        {
            if (!CanRequestDevicePairing)
            {
                return Task.FromResult(
                    new StreamConnectPairingResult(
                        "Die Geraeteauthentifizierung ist noch nicht verfuegbar."
                    )
                );
            }

            // Capture the endpoint configuration on the main thread.
            string authBaseUrl = _config.DeviceAuthBaseUrl;
            string gatewayUrl = _config.GatewayUrl;
            string directory = _credentialDirectory;

            return Task.Run(async () =>
            {
                try
                {
                    cancellationToken.ThrowIfCancellationRequested();

                    var auth = new StreamConnectDeviceAuth(
                        authBaseUrl,
                        gatewayUrl,
                        directory
                    );

                    return await auth.RequestPairingCodeAsync(
                        cancellationToken
                    ).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return new StreamConnectPairingResult(
                        cancellationToken.IsCancellationRequested
                            ? "Kopplungsanfrage abgebrochen."
                            : "Zeitlimit der Kopplungsanfrage erreicht."
                    );
                }
                catch (Exception)
                {
                    // Never log exception bodies, credentials,
                    // response bodies or pairing codes.
                    return new StreamConnectPairingResult(
                        "Kopplungsanfrage fehlgeschlagen. Pruefe die Gateway-Verbindung."
                    );
                }
            });
        }

        public void RequestReconnect()
        {
            if (_destroyed || _authorizationRejected)
                return;

            _retryAttempt = 0;
            _retryScheduled = false;

            if (_connecting)
            {
                if (_cancellation != null)
                    _cancellation.Cancel();

                return;
            }

            StartConnection();
        }

        private string _credentialDirectory;

        private readonly StreamConnectChannelState _channels =
            new StreamConnectChannelState();

        private int _refreshRequested;
        private float _nextChannelRefreshAt;
        private volatile string _settingsStatus = "";

        public string SettingsStatus
        {
            get { return _settingsStatus; }
        }

        public StreamConnectConfig Configuration
        {
            get { return _config; }
        }

        public void UpdateConfiguration(
            Action<StreamConnectConfig> update)
        {
            if (_config == null || update == null)
                return;

            StreamConnectConfig previous =
                JsonConvert.DeserializeObject<StreamConnectConfig>(
                    JsonConvert.SerializeObject(_config)
                );

            try
            {
                update(_config);
                _config.ValidateClientSettings();
                _config.Save();

                if (_hud != null)
                    _hud.ApplyConfiguration(_config);

                _settingsStatus = "Einstellungen gespeichert.";
            }
            catch (Exception ex)
            {
                _config = previous;

                if (_hud != null)
                    _hud.ApplyConfiguration(_config);

                _settingsStatus = "Speichern fehlgeschlagen.";
                QueueLog(
                    "Client settings save failed: " +
                    ex.GetType().Name
                );
            }
        }

        public void RestoreHudDefaults()
        {
            UpdateConfiguration(
                config => config.RestoreHudDefaults()
            );
        }

        public void RestoreFilterDefaults()
        {
            UpdateConfiguration(
                config => config.RestoreFilterDefaults()
            );
        }

        public void FlushSettings()
        {
            if (_config == null)
                return;

            try
            {
                _config.Save();
                _settingsStatus = "Einstellungen gespeichert.";
            }
            catch (Exception ex)
            {
                _settingsStatus = "Speichern fehlgeschlagen.";
                Debug.LogError(
                    "[HKC StreamConnect] Settings flush failed: " +
                    ex.GetType().Name
                );
            }
        }

        public StreamConnectChannelInfo[] GetAvailableChannels()
        {
            return _channels.GetAvailable();
        }

        public string[] GetAvailableChannelIds()
        {
            var result = new List<string>();

            foreach (var channel in _channels.GetAvailable())
                result.Add(channel.ChannelId);

            return result.ToArray();
        }

        public bool IsChannelDesired(string id)
        {
            return _channels.IsDesired(id);
        }

        public bool IsChannelConfirmed(string id)
        {
            return _channels.IsConfirmed(id);
        }

        public void RequestChannelRefresh()
        {
            Interlocked.Exchange(ref _refreshRequested, 1);
        }

        public void SetChannelDesired(string id, bool enabled)
        {
            if (_config == null || !_sessionReady)
                return;

            string[] previous = _channels.GetDesired();
            string[] previousConfig = _config.SelectedChannelIds;

            if (!_channels.SetDesired(id, enabled))
            {
                _settingsStatus =
                    "Auswahl nicht moeglich oder Limit erreicht.";
                return;
            }

            try
            {
                _config.SelectedChannelIds =
                    _channels.GetDesired();

                _config.Save();

                _settingsStatus = "Auswahl gespeichert.";

                RequestChannelRefresh();
            }
            catch (Exception ex)
            {
                _channels.Initialize(previous);
                _config.SelectedChannelIds = previousConfig;

                _settingsStatus =
                    "Speichern fehlgeschlagen.";

                QueueLog(
                    "Channel settings save failed: " +
                    ex.GetType().Name
                );
            }
        }

        public bool HudVisible
        {
            get
            {
                return _config != null &&
                    _config.HudVisible;
            }
        }

        public void SetHudVisible(bool visible)
        {
            if (_config == null)
                return;

            bool previous = _config.HudVisible;

            try
            {
                _config.HudVisible = visible;
                _config.Save();

                if (_hud != null)
                    _hud.ApplyConfiguration(_config);

                _settingsStatus = "HUD-Einstellung gespeichert.";
            }
            catch (Exception ex)
            {
                _config.HudVisible = previous;

                if (_hud != null)
                    _hud.ApplyConfiguration(_config);

                _settingsStatus =
                    "Speichern fehlgeschlagen.";

                QueueLog(
                    "HUD settings save failed: " +
                    ex.GetType().Name
                );
            }
        }

        private void Start()
        {
            _hud = GetComponent<StreamConnectHud>();

            try
            {
                _config = StreamConnectConfig.Load();

                _channels.Initialize(
                    _config.GetPreferredChannels()
                );

                if (_hud != null)
                    _hud.ApplyConfiguration(_config);

                _credentialDirectory = Path.Combine(
                    Application.persistentDataPath,
                    "HKC_StreamConnect",
                    "credentials"
                );

                StartConnection();
            }
            catch (Exception ex)
            {
                Debug.LogError(
                    "[HKC StreamConnect] Configuration loading failed: " + ex
                );
            }
        }

        private void Update()
        {
            if (_retryRequested)
            {
                _retryRequested = false;

                if (!_destroyed && !_authorizationRejected)
                {
                    if (_retryAttempt < 6)
                        _retryAttempt++;

                    float seconds = Mathf.Min(
                        60f,
                        Mathf.Pow(2f, _retryAttempt)
                    );

                    seconds = Mathf.Min(
                        60f,
                        seconds + UnityEngine.Random.Range(0f, 0.75f)
                    );

                    _nextReconnectAt =
                        Time.realtimeSinceStartup + seconds;

                    _retryScheduled = true;

                    QueueLog(
                        "Reconnect scheduled in " +
                        seconds.ToString("F1") + " seconds."
                    );
                }
            }

            if (_retryScheduled &&
                !_connecting &&
                !_authorizationRejected &&
                !_destroyed &&
                Time.realtimeSinceStartup >= _nextReconnectAt)
            {
                _retryScheduled = false;
                StartConnection();
            }

            if (_sessionReady)
            {
                _retryAttempt = 0;

                if (Time.realtimeSinceStartup >=
                    _nextChannelRefreshAt)
                {
                    _nextChannelRefreshAt =
                        Time.realtimeSinceStartup + 15f;

                    RequestChannelRefresh();
                }
            }


            lock (_queueLock)
            {
                while (_pendingLogs.Count > 0)
                    Debug.Log("[HKC StreamConnect] " + _pendingLogs.Dequeue());

                while (_pendingChat.Count > 0)
                {
                    PendingChat chat = _pendingChat.Dequeue();

                    if (_hud != null &&
                        _sessionReady &&
                        _channels.CanDisplayChat(chat.ChannelId))
                    {
                        _hud.AddChatMessage(
                            chat.ChannelName,
                            chat.UserLogin,
                            chat.UserDisplayName,
                            chat.Text
                        );
                    }
                }
            }
        }

        private void QueueLog(string text)
        {
            lock (_queueLock)
            {
                if (_pendingLogs.Count >= MaxPendingLogs)
                    _pendingLogs.Dequeue();

                _pendingLogs.Enqueue(text);
            }
        }

        private void StartConnection()
        {
            if (_destroyed ||
                _config == null ||
                _connecting ||
                _authorizationRejected)
                return;

            if (_socket != null &&
                _socket.State == WebSocketState.Open)
                return;

            _betaAccessPending = false;
            _connecting = true;
            _sessionReady = false;
            _connectionStatus = "Authentifizierung";

            if (_cancellation != null)
                _cancellation.Dispose();

            _cancellation = new CancellationTokenSource();

            CancellationToken token = _cancellation.Token;

            _ = Task.Run(
                () => AuthenticateAndConnectAsync(token)
            );
        }

        private async Task AuthenticateAndConnectAsync(
            CancellationToken cancellationToken)
        {
            try
            {
                var auth = new StreamConnectDeviceAuth(
                    _config.DeviceAuthBaseUrl,
                    _config.GatewayUrl,
                    _credentialDirectory
                );

                string ticket = await auth.RequestTicketAsync(
                    QueueLog,
                    cancellationToken,
                    reference => _deviceReference = reference
                ).ConfigureAwait(false);

                await ConnectAsync(
                    ticket,
                    cancellationToken
                ).ConfigureAwait(false);
            }
            catch (StreamConnectBetaPendingException)
            {
                _betaAccessPending = true;
                _connectionStatus = "Beta-Freigabe ausstehend";

                QueueLog(
                    "Beta access pending. Manual retry required."
                );
            }
            catch (StreamConnectDeviceRejectedException)
            {
                _authorizationRejected = true;
                _connectionStatus = "Geraet abgelehnt";

                QueueLog(
                    "Device authorization rejected. " +
                    "Automatic reconnect disabled."
                );
            }
            catch (OperationCanceledException)
            {
                QueueLog("Automatic authentication cancelled.");
            }
            catch (Exception ex)
            {
                // Never log response bodies, credentials or tickets.
                QueueLog(
                    "Automatic authentication failed: " +
                    ex.GetType().Name
                );


            }
            finally
            {
                _sessionReady = false;

                _connecting = false;

                if (!_destroyed &&
                    !_authorizationRejected &&
                    !_betaAccessPending)
                {
                    _connectionStatus = "Warte auf Reconnect";
                    _retryRequested = true;
                }
            }
        }

        private async Task ConnectAsync(
            string ticket,
            CancellationToken cancellationToken)
        {
            ClientWebSocket socket = null;

            CancellationTokenSource sessionCancellation = null;
            Task refreshTask = null;

            try
            {
                socket = new ClientWebSocket();
                _socket = socket;

                _connectionStatus = "Verbindungsaufbau";
                QueueLog("Connecting to gateway...");

                await socket.ConnectAsync(
                    new Uri(_config.GatewayUrl),
                    cancellationToken
                ).ConfigureAwait(false);

                QueueLog("Gateway WebSocket connected.");

                await SendAsync(
                    socket,
                    "auth.authenticate",
                    new { ticket = ticket },
                    cancellationToken
                ).ConfigureAwait(false);

                bool authenticated = false;
                bool ready = false;
                sessionCancellation =
                    CancellationTokenSource.CreateLinkedTokenSource(
                        cancellationToken
                    );

                while (!cancellationToken.IsCancellationRequested &&
                       socket.State == WebSocketState.Open)
                {
                    string json = await ReceiveAsync(
                        socket,
                        cancellationToken
                    ).ConfigureAwait(false);

                    if (json == null)
                        break;

                    JObject message = JObject.Parse(json);

                    if (message.Value<int>("protocolVersion") != 1)
                        throw new InvalidOperationException(
                            "Unsupported protocol version."
                        );

                    string type = message.Value<string>("type");
                    JObject payload = message["payload"] as JObject;

                    if (payload == null)
                        throw new InvalidOperationException(
                            "Invalid gateway payload."
                        );

                    if (type == "auth.result")
                    {
                        if (authenticated ||
                            payload.Value<bool>("authenticated") != true)
                        {
                            throw new InvalidOperationException(
                                "Gateway authentication rejected or duplicated."
                            );
                        }

                        authenticated = true;
                        _connectionStatus = "Authentifiziert";
                        QueueLog("Gateway authenticated.");

                        await SendAsync(
                            socket,
                            "client.hello",
                            new
                            {
                                clientVersion = ClientVersion.Value,
                                gameVersion = "3.4",
                                modVersion = ClientVersion.Value
                            },
                            cancellationToken
                        ).ConfigureAwait(false);
                    }
                    else if (type == "connection.ready")
                    {
                        if (!authenticated || ready)
                            throw new InvalidOperationException(
                                "Unexpected connection.ready."
                            );

                        ready = true;
                        _sessionReady = true;
                        _connectionStatus = "Verbunden";
                        QueueLog("Gateway connection.ready received.");

                        await SendAsync(
                            socket,
                            "channel.list.get",
                            new { },
                            cancellationToken
                        ).ConfigureAwait(false);

                        QueueLog("Available channel list requested.");

                        refreshTask = RefreshChannelsAsync(
                            socket,
                            sessionCancellation
                        );
                    }
                    else if (type == "channel.list.updated")
                    {
                        if (!ready)
                            throw new InvalidOperationException(
                                "Channel list received before ready."
                            );

                        _channels.UpdateAvailable(
                            payload["channels"] as JArray
                        );

                        QueueLog(
                            "Available Twitch channels: " +
                            _channels.GetAvailable().Length
                        );

                        string[] requested =
                            _channels.GetRequestedSelection();

                        await SendAsync(
                            socket,
                            "channel.selection.set",
                            new { channelIds = requested },
                            cancellationToken
                        ).ConfigureAwait(false);
                    }

                    else if (type == "channel.selection.updated")
                    {
                        if (!ready)
                            throw new InvalidOperationException(
                                "Channel selection before ready."
                            );

                        JArray ids =
                            payload["channelIds"] as JArray;

                        _channels.UpdateConfirmed(ids);

                        QueueLog(
                            "Channel selection confirmed. Count: " +
                            ids.Count
                        );
                    }

                    else if (type == "chat.message")
                    {
                        if (!ready)
                            throw new InvalidOperationException(
                                "Chat received before ready."
                            );

                        string deliveryId =
                            message.Value<string>("messageId");

                        JObject author =
                            payload["author"] as JObject;

                        JObject channel =
                            payload["channel"] as JObject;

                        if (string.IsNullOrWhiteSpace(deliveryId) ||
                            author == null ||
                            channel == null)
                        {
                            throw new InvalidOperationException(
                                "Invalid chat message."
                            );
                        }

                        string channelId =
                            channel.Value<string>("id");

                        string channelLogin =
                            channel.Value<string>("login");

                        string channelName =
                            channel.Value<string>("displayName");

                        string name =
                            author.Value<string>("displayName");
                        string login =
                            author.Value<string>("login");

                        string text =
                            payload.Value<string>("text");

                        if (string.IsNullOrWhiteSpace(channelId) ||
                            string.IsNullOrWhiteSpace(name) ||
                            text == null)
                        {
                            throw new InvalidOperationException(
                                "Invalid chat metadata."
                            );
                        }

                        if (_channels.CanDisplayChat(channelId))
                        {
                            if (string.IsNullOrWhiteSpace(channelName))
                                channelName = channelLogin;

                            if (string.IsNullOrWhiteSpace(channelName))
                                channelName = channelId;

                            lock (_queueLock)
                            {
                                if (_pendingChat.Count >= 100)
                                    throw new InvalidOperationException(
                                        "HUD chat queue is full."
                                    );

                                _pendingChat.Enqueue(
                                    new PendingChat
                                    {
                                        ChannelId = channelId,
                                        ChannelName = channelName,
                                        UserLogin = login,
                                        UserDisplayName = name,
                                        Text = text
                                    }
                                );
                            }

                            await SendAsync(
                                socket,
                                "chat.ack",
                                new { messageId = deliveryId },
                                cancellationToken
                            ).ConfigureAwait(false);

                            QueueLog("Chat received and ACK sent.");
                        }
                        else
                        {
                            QueueLog(
                                "Chat suppressed by channel selection."
                            );
                        }
                    }

                    else if (type == "error")
                    {
                        QueueLog("Gateway reported a protocol error.");
                    }
                }
            }
            catch (OperationCanceledException)
            {
                QueueLog("Connection cancelled.");
            }
            catch (Exception ex)
            {
                QueueLog("Connection failed: " + ex.GetType().Name);
            }
            finally
            {
                _sessionReady = false;

                if (sessionCancellation != null)
                    sessionCancellation.Cancel();

                if (socket != null)
                    socket.Abort();

                if (refreshTask != null)
                {
                    try
                    {
                        await refreshTask.ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                    }
                    catch (Exception ex)
                    {
                        QueueLog(
                            "Refresh worker stopped: " +
                            ex.GetType().Name
                        );
                    }
                }

                if (socket != null)
                    socket.Dispose();

                if (sessionCancellation != null)
                    sessionCancellation.Dispose();

                if (ReferenceEquals(_socket, socket))
                    _socket = null;

                _channels.ResetSession();

                lock (_queueLock)
                    _pendingChat.Clear();

                Interlocked.Exchange(ref _refreshRequested, 0);
            }
        }

        private async Task RefreshChannelsAsync(
            ClientWebSocket socket,
            CancellationTokenSource sessionCancellation)
        {
            CancellationToken token =
                sessionCancellation.Token;

            try
            {
                while (!token.IsCancellationRequested &&
                       socket.State == WebSocketState.Open)
                {
                    await Task.Delay(
                        250,
                        token
                    ).ConfigureAwait(false);

                    if (Interlocked.Exchange(
                        ref _refreshRequested, 0) == 0)
                        continue;

                    await SendAsync(
                        socket,
                        "channel.list.get",
                        new { },
                        token
                    ).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException)
            {
            }
            catch (Exception ex)
            {
                QueueLog(
                    "Channel refresh failed: " +
                    ex.GetType().Name
                );

                socket.Abort();
            }
        }

        private async Task SendAsync(
            ClientWebSocket socket,
            string type,
            object payload,
            CancellationToken cancellationToken)
        {
            var envelope = new
            {
                protocolVersion = 1,
                messageId = Guid.NewGuid().ToString(),
                type = type,
                sentAt = DateTimeOffset.UtcNow.ToString("o"),
                payload = payload
            };

            byte[] bytes = Encoding.UTF8.GetBytes(
                JsonConvert.SerializeObject(envelope)
            );

            await _sendLock.WaitAsync(
                cancellationToken
            ).ConfigureAwait(false);

            try
            {
                await socket.SendAsync(
                    new ArraySegment<byte>(bytes),
                    WebSocketMessageType.Text,
                    true,
                    cancellationToken
                ).ConfigureAwait(false);
            }
            finally
            {
                _sendLock.Release();
            }
        }

        private static async Task<string> ReceiveAsync(
            ClientWebSocket socket,
            CancellationToken cancellationToken)
        {
            byte[] buffer = new byte[8192];

            using (var stream = new MemoryStream())
            {
                while (true)
                {
                    WebSocketReceiveResult result =
                        await socket.ReceiveAsync(
                            new ArraySegment<byte>(buffer),
                            cancellationToken
                        ).ConfigureAwait(false);

                    if (result.MessageType == WebSocketMessageType.Close)
                        return null;

                    if (result.MessageType != WebSocketMessageType.Text)
                        throw new InvalidOperationException(
                            "Unexpected WebSocket message type."
                        );

                    stream.Write(buffer, 0, result.Count);

                    if (stream.Length > 262144)
                        throw new InvalidOperationException(
                            "Gateway message exceeds size limit."
                        );

                    if (result.EndOfMessage)
                        break;
                }

                return Encoding.UTF8.GetString(stream.ToArray());
            }
        }

        private void OnDestroy()
        {
            FlushSettings();
            _destroyed = true;
            _sessionReady = false;
            _connectionStatus = "Offline";

            if (_cancellation != null)
                _cancellation.Cancel();
        }

        private void OnApplicationQuit()
        {
            FlushSettings();
        }
    }
}
