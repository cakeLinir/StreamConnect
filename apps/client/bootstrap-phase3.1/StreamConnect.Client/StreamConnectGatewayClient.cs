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
        private StreamConnectConfig _config;

        private readonly object _queueLock = new object();
        private readonly Queue<string> _pendingChat = new Queue<string>();
        private readonly Queue<string> _pendingLogs = new Queue<string>();

        private ClientWebSocket _socket;
        private CancellationTokenSource _cancellation;
        private StreamConnectHud _hud;

        private volatile bool _connecting;
        private volatile bool _destroyed;

        private string TicketPath
        {
            get
            {
                return Path.Combine(
                    Application.persistentDataPath,
                    "HKC_StreamConnect",
                    "hud-ticket.txt"
                );
            }
        }

        private void Start()
        {
            _hud = GetComponent<StreamConnectHud>();

            try
            {
                _config = StreamConnectConfig.Load();

                if (_hud != null)
                    _hud.ApplyConfiguration(_config);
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
            if (Input.GetKeyDown(KeyCode.F9) && !_connecting)
                StartConnection();

            lock (_queueLock)
            {
                while (_pendingLogs.Count > 0)
                    Debug.Log("[HKC StreamConnect] " + _pendingLogs.Dequeue());

                while (_pendingChat.Count > 0)
                {
                    string text = _pendingChat.Dequeue();

                    if (_hud != null)
                        _hud.AddChatMessage(text);
                }
            }
        }

        private void QueueLog(string text)
        {
            lock (_queueLock)
                _pendingLogs.Enqueue(text);
        }

        private void StartConnection()
        {
            if (_destroyed || _config == null)
                return;

            if (_socket != null && _socket.State == WebSocketState.Open)
            {
                Debug.Log("[HKC StreamConnect] Connection already open.");
                return;
            }

            string ticket;

            try
            {
                if (!File.Exists(TicketPath))
                {
                    Debug.LogWarning(
                        "[HKC StreamConnect] Ticket file not found: " + TicketPath
                    );
                    return;
                }

                ticket = File.ReadAllText(TicketPath).Trim();

                if (string.IsNullOrEmpty(ticket))
                {
                    Debug.LogWarning("[HKC StreamConnect] Ticket file is empty.");
                    return;
                }

                File.Delete(TicketPath);
            }
            catch (Exception ex)
            {
                Debug.LogError("[HKC StreamConnect] Ticket read failed: " + ex);
                return;
            }

            _connecting = true;
            _cancellation = new CancellationTokenSource();

            _ = ConnectAsync(ticket, _cancellation.Token);
        }

        private async Task ConnectAsync(
            string ticket,
            CancellationToken cancellationToken)
        {
            ClientWebSocket socket = null;

            try
            {
                socket = new ClientWebSocket();
                _socket = socket;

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
                bool channelSelected = false;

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
                        QueueLog("Gateway authenticated.");

                        await SendAsync(
                            socket,
                            "client.hello",
                            new
                            {
                                clientVersion = "0.1.0",
                                gameVersion = "3.4",
                                modVersion = "0.1.0"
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
                        QueueLog("Gateway connection.ready received.");

                        await SendAsync(
                            socket,
                            "channel.selection.set",
                            new { channelIds = new[] { _config.ChannelId } },
                            cancellationToken
                        ).ConfigureAwait(false);

                        QueueLog("Channel selection requested.");
                    }
                    else if (type == "channel.selection.updated")
                    {
                        if (!ready)
                            throw new InvalidOperationException(
                                "Channel selection before ready."
                            );

                        JArray ids = payload["channelIds"] as JArray;

                        if (ids == null ||
                            ids.Count != 1 ||
                            ids[0].Value<string>() != _config.ChannelId)
                        {
                            throw new InvalidOperationException(
                                "Gateway returned unexpected channel selection."
                            );
                        }

                        channelSelected = true;
                        QueueLog("Channel selection confirmed: " + _config.ChannelId);
                    }
                    else if (type == "chat.message")
                    {
                        if (!channelSelected)
                            throw new InvalidOperationException(
                                "Chat received before channel selection."
                            );

                        string deliveryId = message.Value<string>("messageId");
                        JObject author = payload["author"] as JObject;
                        JObject channel = payload["channel"] as JObject;

                        if (string.IsNullOrWhiteSpace(deliveryId) ||
                            author == null ||
                            channel == null ||
                            channel.Value<string>("id") != _config.ChannelId)
                        {
                            throw new InvalidOperationException(
                                "Invalid chat message."
                            );
                        }

                        string name = author.Value<string>("displayName");
                        string text = payload.Value<string>("text");

                        if (string.IsNullOrWhiteSpace(name) || text == null)
                            throw new InvalidOperationException(
                                "Chat author or text missing."
                            );

                        string display = name + ": " + text;

                        lock (_queueLock)
                        {
                            if (_pendingChat.Count >= 100)
                                throw new InvalidOperationException(
                                    "HUD chat queue is full."
                                );

                            _pendingChat.Enqueue(display);
                        }

                        await SendAsync(
                            socket,
                            "chat.ack",
                            new { messageId = deliveryId },
                            cancellationToken
                        ).ConfigureAwait(false);

                        QueueLog("Chat received and ACK sent.");
                    }
                    else if (type == "error")
                    {
                        QueueLog(
                            "Gateway error: " +
                            payload.ToString(Formatting.None)
                        );
                    }
                }
            }
            catch (OperationCanceledException)
            {
                QueueLog("Connection cancelled.");
            }
            catch (Exception ex)
            {
                QueueLog("Connection failed: " + ex);
            }
            finally
            {
                if (socket != null)
                    socket.Dispose();

                if (ReferenceEquals(_socket, socket))
                    _socket = null;

                _connecting = false;
            }
        }

        private static async Task SendAsync(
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

            await socket.SendAsync(
                new ArraySegment<byte>(bytes),
                WebSocketMessageType.Text,
                true,
                cancellationToken
            ).ConfigureAwait(false);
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
            _destroyed = true;

            if (_cancellation != null)
                _cancellation.Cancel();
        }
    }
}
