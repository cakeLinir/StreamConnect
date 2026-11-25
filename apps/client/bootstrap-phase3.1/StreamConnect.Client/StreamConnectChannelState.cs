using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectChannelInfo
    {
        public readonly string ChannelId;
        public readonly string ChannelLogin;
        public readonly string DisplayName;

        public StreamConnectChannelInfo(
            string channelId,
            string channelLogin,
            string displayName)
        {
            ChannelId = channelId;
            ChannelLogin = channelLogin;
            DisplayName = displayName;
        }
    }

    public sealed class StreamConnectChannelState
    {
        private readonly object _sync = new object();

        private StreamConnectChannelInfo[] _available =
            new StreamConnectChannelInfo[0];

        private readonly HashSet<string> _desired =
            new HashSet<string>(StringComparer.Ordinal);

        private readonly HashSet<string> _confirmed =
            new HashSet<string>(StringComparer.Ordinal);

        public void Initialize(string[] preferred)
        {
            lock (_sync)
            {
                _desired.Clear();

                if (preferred == null)
                    return;

                foreach (string id in preferred)
                {
                    ValidateId(id);

                    if (_desired.Count >= 100 &&
                        !_desired.Contains(id))
                    {
                        throw new InvalidOperationException(
                            "Too many preferred channels."
                        );
                    }

                    _desired.Add(id);
                }
            }
        }

        private static void ValidateId(string id)
        {
            if (string.IsNullOrWhiteSpace(id) ||
                id.Length > 128)
            {
                throw new InvalidOperationException(
                    "Invalid channel ID."
                );
            }
        }

        public void UpdateAvailable(JArray channels)
        {
            if (channels == null)
                throw new InvalidOperationException(
                    "Invalid channel list."
                );

            var result =
                new List<StreamConnectChannelInfo>();

            var seen =
                new HashSet<string>(StringComparer.Ordinal);

            foreach (JToken token in channels)
            {
                JObject channel = token as JObject;

                if (channel == null)
                    throw new InvalidOperationException(
                        "Invalid channel metadata."
                    );

                string id =
                    channel.Value<string>("channelId");

                string login =
                    channel.Value<string>("channelLogin");

                string name =
                    channel.Value<string>("displayName");

                ValidateId(id);

                if (string.IsNullOrWhiteSpace(login))
                    throw new InvalidOperationException(
                        "Missing channel login."
                    );

                if (!seen.Add(id))
                    continue;

                result.Add(
                    new StreamConnectChannelInfo(
                        id,
                        login,
                        string.IsNullOrWhiteSpace(name)
                            ? login
                            : name
                    )
                );
            }

            lock (_sync)
            {
                _available = result.ToArray();

                _confirmed.RemoveWhere(
                    id => !seen.Contains(id)
                );
            }
        }

        public StreamConnectChannelInfo[] GetAvailable()
        {
            lock (_sync)
                return (StreamConnectChannelInfo[])
                    _available.Clone();
        }

        public string[] GetDesired()
        {
            lock (_sync)
            {
                var result = new List<string>(_desired);
                result.Sort(StringComparer.Ordinal);
                return result.ToArray();
            }
        }

        public bool IsDesired(string id)
        {
            lock (_sync)
                return _desired.Contains(id);
        }

        public bool IsConfirmed(string id)
        {
            lock (_sync)
                return _confirmed.Contains(id);
        }

        public bool SetDesired(string id, bool enabled)
        {
            ValidateId(id);

            lock (_sync)
            {
                if (!enabled)
                    return _desired.Remove(id);

                bool available = false;

                foreach (var channel in _available)
                {
                    if (channel.ChannelId == id)
                    {
                        available = true;
                        break;
                    }
                }

                if (!available)
                    return false;

                if (_desired.Count >= 100 &&
                    !_desired.Contains(id))
                    return false;

                return _desired.Add(id);
            }
        }

        public string[] GetRequestedSelection()
        {
            lock (_sync)
            {
                var result = new List<string>();

                foreach (var channel in _available)
                {
                    if (_desired.Contains(channel.ChannelId))
                        result.Add(channel.ChannelId);
                }

                result.Sort(StringComparer.Ordinal);

                return result.ToArray();
            }
        }

        public void UpdateConfirmed(JArray ids)
        {
            if (ids == null || ids.Count > 100)
                throw new InvalidOperationException(
                    "Invalid confirmed channel selection."
                );

            var result =
                new HashSet<string>(StringComparer.Ordinal);

            foreach (JToken token in ids)
            {
                string id = token.Value<string>();

                ValidateId(id);
                result.Add(id);
            }

            lock (_sync)
            {
                _confirmed.Clear();

                foreach (string id in result)
                    _confirmed.Add(id);
            }
        }

        public bool CanDisplayChat(string id)
        {
            lock (_sync)
            {
                if (!_desired.Contains(id) ||
                    !_confirmed.Contains(id))
                    return false;

                foreach (var channel in _available)
                {
                    if (channel.ChannelId == id)
                        return true;
                }

                return false;
            }
        }

        public void ResetSession()
        {
            lock (_sync)
            {
                _available =
                    new StreamConnectChannelInfo[0];

                _confirmed.Clear();

                // Preserve local user preferences.
            }
        }
    }
}