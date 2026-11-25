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
    internal sealed class StreamConnectDeviceRejectedException
        : Exception
    {
        public StreamConnectDeviceRejectedException()
            : base("Device authorization rejected.")
        {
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
            CancellationToken cancellationToken)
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