using System;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace HKC.StreamConnect.Client
{
    internal sealed class StreamConnectBetaPendingException : Exception
    {
        public StreamConnectBetaPendingException()
            : base("Beta access pending.")
        {
        }
    }

    internal sealed class StreamConnectDeviceRejectedException
        : Exception
    {
        public StreamConnectDeviceRejectedException()
            : base("Device authorization rejected.")
        {
        }
    }

    internal sealed class StreamConnectPairingResult
    {
        internal readonly string Message;
        internal readonly string Code;
        internal readonly long ExpiresAt;

        internal StreamConnectPairingResult(
            string message,
            string code = null,
            long expiresAt = 0)
        {
            Message = message;
            Code = code;
            ExpiresAt = expiresAt;
        }

        internal bool HasCode
        {
            get
            {
                return !string.IsNullOrEmpty(Code) &&
                    ExpiresAt >
                        DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
        }
    }

    internal sealed class StreamConnectCreatorStatus
    {
        internal readonly bool Known;
        internal readonly bool Linked;
        internal readonly string Name;
        internal readonly bool CodeActive;
        internal readonly string Message;
        internal readonly bool Backoff;

        internal StreamConnectCreatorStatus(
            bool known,
            bool linked,
            string name,
            bool codeActive,
            string message,
            bool backoff = false)
        {
            Known = known;
            Linked = linked;
            Name = name;
            CodeActive = codeActive;
            Message = message;
            Backoff = backoff;
        }

        internal static StreamConnectCreatorStatus Unknown(
            string message,
            bool backoff = false)
        {
            return new StreamConnectCreatorStatus(
                false,
                false,
                null,
                false,
                message,
                backoff
            );
        }
    }

    internal sealed class StreamConnectDeviceAuth
    {
        private readonly Uri _baseUri;
        private readonly StreamConnectCredentialStore _store;

        public StreamConnectDeviceAuth(
            string authBaseUrl,
            string gatewayUrl,
            string credentialDirectory)
        {
            _baseUri = ValidateEndpoints(
                authBaseUrl,
                gatewayUrl
            );

            _store = new StreamConnectCredentialStore(
                credentialDirectory,
                _baseUri.AbsoluteUri + "|" +
                new Uri(gatewayUrl).AbsoluteUri
            );
        }

        private static Uri ValidateEndpoints(
            string authBaseUrl,
            string gatewayUrl)
        {
            Uri auth;
            Uri gateway;

            if (!Uri.TryCreate(
                    authBaseUrl,
                    UriKind.Absolute,
                    out auth
                ) ||
                !Uri.TryCreate(
                    gatewayUrl,
                    UriKind.Absolute,
                    out gateway
                ))
            {
                throw new InvalidOperationException(
                    "Invalid StreamConnect endpoint."
                );
            }

            if (!string.IsNullOrEmpty(auth.UserInfo) ||
                !string.IsNullOrEmpty(auth.Query) ||
                !string.IsNullOrEmpty(auth.Fragment) ||
                auth.AbsolutePath != "/" ||
                !string.IsNullOrEmpty(gateway.UserInfo) ||
                !string.IsNullOrEmpty(gateway.Query) ||
                !string.IsNullOrEmpty(gateway.Fragment))
            {
                throw new InvalidOperationException(
                    "Invalid StreamConnect endpoint format."
                );
            }

            bool local =
                auth.Scheme == "http" &&
                gateway.Scheme == "ws" &&
                auth.IsLoopback &&
                gateway.IsLoopback;

            bool secure =
                auth.Scheme == "https" &&
                gateway.Scheme == "wss" &&
                string.Equals(
                    auth.Host,
                    gateway.Host,
                    StringComparison.OrdinalIgnoreCase
                ) &&
                auth.Port == gateway.Port;

            if (!local && !secure)
                throw new InvalidOperationException(
                    "Insecure or mismatched StreamConnect endpoints."
                );

            return auth;
        }

        public async Task<string> RequestTicketAsync(
            Action<string> log,
            CancellationToken cancellationToken,
            Action<string> onDeviceReference = null)
        {
            cancellationToken.ThrowIfCancellationRequested();

            var credential = _store.Load();

            using (var handler = new HttpClientHandler())
            {
                handler.AllowAutoRedirect = false;
                handler.UseCookies = false;

                if (_baseUri.IsLoopback)
                    handler.UseProxy = false;

                using (var http = new HttpClient(handler))
                {
                    http.Timeout = TimeSpan.FromSeconds(10);
                    http.MaxResponseContentBufferSize = 16384;

                    if (credential == null)
                    {
                        log("Registering local device.");

                        JObject registration = await PostAsync(
                            http,
                            "/api/v1/devices/register",
                            new { },
                            HttpStatusCode.Created,
                            cancellationToken
                        ).ConfigureAwait(false);

                        credential = new StreamConnectDeviceCredential
                        {
                            DeviceId =
                                registration.Value<string>("deviceId"),
                            Credential =
                                registration.Value<string>("credential")
                        };

                        StreamConnectCredentialStore.Validate(
                            credential
                        );

                        _store.Save(credential);

                        log("Protected device credential saved.");
                    }
                    else
                    {
                        log("Existing protected device credential loaded.");
                    }

                    if (onDeviceReference != null &&
                        System.Text.RegularExpressions.Regex.IsMatch(
                            credential.DeviceId,
                            @"^device:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
                        ))
                    {
                        onDeviceReference(
                            credential.DeviceId.Substring(
                                credential.DeviceId.Length - 12
                            )
                        );
                    }

                    JObject result = await PostAsync(
                        http,
                        "/api/v1/hud/ticket",
                        new
                        {
                            deviceId = credential.DeviceId,
                            credential = credential.Credential
                        },
                        HttpStatusCode.OK,
                        cancellationToken
                    ).ConfigureAwait(false);

                    string ticket = result.Value<string>("ticket");

                    if (string.IsNullOrEmpty(ticket) ||
                        ticket.Length != 43)
                    {
                        throw new InvalidOperationException(
                            "Invalid gateway ticket response."
                        );
                    }

                    log("Automatic HUD ticket received.");

                    return ticket;
                }
            }
        }

        internal static string GetPairingDashboardUrl(
            string authBaseUrl,
            string gatewayUrl)
        {
            Uri auth = ValidateEndpoints(
                authBaseUrl,
                gatewayUrl
            );

            if (auth.Scheme == "http")
            {
                // Explicit mapping for the isolated development lab.
                if (!auth.IsLoopback || auth.Port != 43191)
                    return null;

                return
                    "http://127.0.0.1:43190/dashboard#devices";
            }

            var dashboard = new UriBuilder(auth)
            {
                Path = "/dashboard",
                Query = "",
                Fragment = "devices"
            };

            return dashboard.Uri.AbsoluteUri;
        }

        internal async Task<StreamConnectPairingResult>
            RequestPairingCodeAsync(
                CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();

            // Pairing is deliberately read-only with respect to the
            // existing credential store. Never register or replace
            // a device as part of this operation.
            var credential = _store.Load();

            if (credential == null)
            {
                return new StreamConnectPairingResult(
                    "Dieses Geraet wurde noch nicht registriert."
                );
            }

            StreamConnectCredentialStore.Validate(credential);

            long requestedAt =
                DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            using (var handler = new HttpClientHandler())
            {
                handler.AllowAutoRedirect = false;
                handler.UseCookies = false;

                if (_baseUri.IsLoopback)
                    handler.UseProxy = false;

                using (var http = new HttpClient(handler))
                {
                    http.Timeout = TimeSpan.FromSeconds(10);
                    http.MaxResponseContentBufferSize = 16384;

                    using (var content = new StringContent(
                        JsonConvert.SerializeObject(new
                        {
                            deviceId = credential.DeviceId,
                            credential = credential.Credential
                        }),
                        Encoding.UTF8,
                        "application/json"
                    ))
                    using (var response = await http.PostAsync(
                        new Uri(
                            _baseUri,
                            "/api/v1/devices/pairing"
                        ),
                        content,
                        cancellationToken
                    ).ConfigureAwait(false))
                    {
                        cancellationToken.ThrowIfCancellationRequested();

                        int status = (int)response.StatusCode;

                        if (status != 201)
                        {
                            switch (status)
                            {
                                case 401:
                                    return new StreamConnectPairingResult(
                                        "Die Geraeteauthentifizierung wurde abgelehnt. Die bestehende Identitaet bleibt unveraendert."
                                    );

                                case 404:
                                    return new StreamConnectPairingResult(
                                        "Die Geraetekopplung ist auf diesem Server noch nicht freigegeben."
                                    );

                                case 409:
                                    return new StreamConnectPairingResult(
                                        "Eine Kopplung ist momentan nicht moeglich. Das Geraet ist moeglicherweise bereits gekoppelt."
                                    );

                                case 429:
                                    return new StreamConnectPairingResult(
                                        "Zu viele Anfragen. Versuche es in etwa einer Minute erneut."
                                    );

                                default:
                                    return new StreamConnectPairingResult(
                                        "Der Gateway hat die Kopplungsanfrage nicht bestaetigt."
                                    );
                            }
                        }

                        string json = await response.Content
                            .ReadAsStringAsync()
                            .ConfigureAwait(false);

                        cancellationToken.ThrowIfCancellationRequested();

                        JObject result = JObject.Parse(json);

                        JToken codeToken = result["code"];
                        JToken expiryToken = result["expiresAt"];

                        if (
                            codeToken == null ||
                            codeToken.Type != JTokenType.String ||
                            expiryToken == null ||
                            expiryToken.Type != JTokenType.Integer
                        )
                        {
                            return new StreamConnectPairingResult(
                                "Ungueltige Kopplungsantwort."
                            );
                        }

                        string code = codeToken.Value<string>();

                        if (code == null || code.Length != 22)
                        {
                            return new StreamConnectPairingResult(
                                "Ungueltiger Kopplungscode."
                            );
                        }

                        foreach (char character in code)
                        {
                            if (!(
                                (character >= 'A' && character <= 'Z') ||
                                (character >= 'a' && character <= 'z') ||
                                (character >= '0' && character <= '9') ||
                                character == '-' ||
                                character == '_'
                            ))
                            {
                                return new StreamConnectPairingResult(
                                    "Ungueltiges Kopplungscodeformat."
                                );
                            }
                        }

                        long expiresAt = Math.Min(
                            expiryToken.Value<long>(),
                            requestedAt + 300000L
                        );

                        if (
                            expiresAt <=
                                DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                        )
                        {
                            return new StreamConnectPairingResult(
                                "Der Kopplungscode ist bereits abgelaufen. Pruefe gegebenenfalls die Systemzeit."
                            );
                        }

                        return new StreamConnectPairingResult(
                            "Kopplungscode erstellt.",
                            code,
                            expiresAt
                        );
                    }
                }
            }
        }

        internal async Task<StreamConnectCreatorStatus>
            RequestCreatorStatusAsync(
                string currentCode,
                CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();

            // Status requests must never register or replace
            // an existing device identity.
            var credential = _store.Load();

            if (credential == null)
            {
                return StreamConnectCreatorStatus.Unknown(
                    "Geraet noch nicht registriert."
                );
            }

            StreamConnectCredentialStore.Validate(credential);

            var body = new JObject
            {
                ["deviceId"] = credential.DeviceId,
                ["credential"] = credential.Credential
            };

            if (!string.IsNullOrEmpty(currentCode))
            {
                using (var sha =
                    System.Security.Cryptography.SHA256.Create())
                {
                    byte[] digest = sha.ComputeHash(
                        Encoding.UTF8.GetBytes(currentCode)
                    );

                    body["codeFingerprint"] =
                        BitConverter.ToString(digest)
                            .Replace("-", "")
                            .ToLowerInvariant();
                }
            }

            using (var handler = new HttpClientHandler())
            {
                handler.AllowAutoRedirect = false;
                handler.UseCookies = false;

                if (_baseUri.IsLoopback)
                    handler.UseProxy = false;

                using (var http = new HttpClient(handler))
                {
                    http.Timeout = TimeSpan.FromSeconds(10);
                    http.MaxResponseContentBufferSize = 16384;

                    using (var content = new StringContent(
                        body.ToString(Formatting.None),
                        Encoding.UTF8,
                        "application/json"))
                    using (var response = await http.PostAsync(
                        new Uri(
                            _baseUri,
                            "/api/v1/devices/pairing?operation=status"
                        ),
                        content,
                        cancellationToken
                    ).ConfigureAwait(false))
                    {
                        cancellationToken.ThrowIfCancellationRequested();

                        int status = (int)response.StatusCode;

                        if (status != 200)
                        {
                            switch (status)
                            {
                                case 401:
                                    return StreamConnectCreatorStatus.Unknown(
                                        "Geraeteauthentifizierung abgelehnt.",
                                        true
                                    );

                                case 404:
                                case 405:
                                    return StreamConnectCreatorStatus.Unknown(
                                        "Live-Status auf diesem Gateway noch nicht verfuegbar.",
                                        true
                                    );

                                case 429:
                                    return StreamConnectCreatorStatus.Unknown(
                                        "Zu viele Statusanfragen. Bitte spaeter erneut versuchen.",
                                        true
                                    );

                                default:
                                    return StreamConnectCreatorStatus.Unknown(
                                        "Gateway hat den Status nicht bestaetigt."
                                    );
                            }
                        }

                        string json = await response.Content
                            .ReadAsStringAsync()
                            .ConfigureAwait(false);

                        cancellationToken.ThrowIfCancellationRequested();

                        JObject result = JObject.Parse(json);

                        JToken linkedToken = result["linked"];
                        JToken nameToken = result["name"];
                        JToken activeToken = result["codeActive"];

                        if (
                            linkedToken == null ||
                            linkedToken.Type != JTokenType.Boolean ||
                            activeToken == null ||
                            activeToken.Type != JTokenType.Boolean ||
                            nameToken == null
                        )
                        {
                            return StreamConnectCreatorStatus.Unknown(
                                "Ungueltige Statusantwort."
                            );
                        }

                        bool linked = linkedToken.Value<bool>();
                        bool active = activeToken.Value<bool>();

                        string name =
                            nameToken.Type == JTokenType.String
                                ? nameToken.Value<string>()
                                : null;

                        if (
                            (linked && (
                                string.IsNullOrWhiteSpace(name) ||
                                name.Length > 40 ||
                                active
                            )) ||
                            (!linked &&
                                nameToken.Type != JTokenType.Null) ||
                            (active &&
                                string.IsNullOrEmpty(currentCode))
                        )
                        {
                            return StreamConnectCreatorStatus.Unknown(
                                "Widerspruechliche Statusantwort."
                            );
                        }

                        return new StreamConnectCreatorStatus(
                            true,
                            linked,
                            name,
                            active,
                            linked
                                ? "Erfolgreich gekoppelt"
                                : active
                                    ? "Kopplung ausstehend"
                                    : "Nicht gekoppelt"
                        );
                    }
                }
            }
        }

        private async Task<JObject> PostAsync(
            HttpClient http,
            string path,
            object body,
            HttpStatusCode expectedStatus,
            CancellationToken cancellationToken)
        {
            using (var content = new StringContent(
                JsonConvert.SerializeObject(body),
                Encoding.UTF8,
                "application/json"
            ))
            using (var response = await http.PostAsync(
                new Uri(_baseUri, path),
                content,
                cancellationToken
            ).ConfigureAwait(false))
            {
                if (response.StatusCode == HttpStatusCode.Forbidden &&
                    path == "/api/v1/hud/ticket")
                {
                    JObject denial = null;

                    try
                    {
                        denial = JObject.Parse(
                            await response.Content
                                .ReadAsStringAsync()
                                .ConfigureAwait(false)
                        );
                    }
                    catch (JsonException)
                    {
                        // Do not log response content.
                    }

                    if (denial != null &&
                        denial.Value<string>("error") ==
                            "BETA_ACCESS_DENIED")
                    {
                        throw new StreamConnectBetaPendingException();
                    }
                }

                if (response.StatusCode == HttpStatusCode.Unauthorized)
                    throw new StreamConnectDeviceRejectedException();

                if (response.StatusCode != expectedStatus)
                    throw new InvalidOperationException(
                        "Device authentication HTTP status: " +
                        (int)response.StatusCode
                    );

                string json = await response.Content
                    .ReadAsStringAsync()
                    .ConfigureAwait(false);

                return JObject.Parse(json);
            }
        }
    }
}