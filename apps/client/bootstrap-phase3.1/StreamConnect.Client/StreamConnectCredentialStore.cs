using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;

namespace HKC.StreamConnect.Client
{
    internal sealed class StreamConnectDeviceCredential
    {
        public string DeviceId;
        public string Credential;
    }

    internal sealed class StreamConnectCredentialStore
    {
        private readonly string _path;
        private readonly byte[] _entropy;

        public StreamConnectCredentialStore(
            string directory,
            string endpointIdentity)
        {
            _entropy = Encoding.UTF8.GetBytes(
                "HKC.StreamConnect.Device.v1|" + endpointIdentity
            );

            string hash;

            using (var sha = SHA256.Create())
            {
                hash = BitConverter.ToString(
                    sha.ComputeHash(_entropy)
                ).Replace("-", "").ToLowerInvariant();
            }

            _path = Path.Combine(
                directory,
                "device-" + hash + ".bin"
            );
        }

        public StreamConnectDeviceCredential Load()
        {
            if (!File.Exists(_path))
                return null;

            var info = new FileInfo(_path);

            if (info.Length < 1 || info.Length > 16384)
                throw new InvalidOperationException(
                    "Invalid protected credential file."
                );

            byte[] encrypted = File.ReadAllBytes(_path);
            byte[] plaintext = null;

            try
            {
                plaintext = ProtectedData.Unprotect(
                    encrypted,
                    _entropy,
                    DataProtectionScope.CurrentUser
                );

                var credential =
                    JsonConvert.DeserializeObject
                        <StreamConnectDeviceCredential>(
                            Encoding.UTF8.GetString(plaintext)
                        );

                Validate(credential);

                return credential;
            }
            finally
            {
                if (plaintext != null)
                    Array.Clear(plaintext, 0, plaintext.Length);
            }
        }

        public void Save(StreamConnectDeviceCredential credential)
        {
            Validate(credential);

            Directory.CreateDirectory(
                Path.GetDirectoryName(_path)
            );

            byte[] plaintext = Encoding.UTF8.GetBytes(
                JsonConvert.SerializeObject(credential)
            );

            string temporaryPath =
                _path + "." + Guid.NewGuid().ToString("N") + ".tmp";

            try
            {
                byte[] encrypted = ProtectedData.Protect(
                    plaintext,
                    _entropy,
                    DataProtectionScope.CurrentUser
                );

                File.WriteAllBytes(temporaryPath, encrypted);

                // Never silently replace an existing identity.
                File.Move(temporaryPath, _path);
            }
            finally
            {
                Array.Clear(plaintext, 0, plaintext.Length);

                if (File.Exists(temporaryPath))
                    File.Delete(temporaryPath);
            }
        }

        public static void Validate(
            StreamConnectDeviceCredential credential)
        {
            Guid id;

            if (credential == null ||
                string.IsNullOrEmpty(credential.DeviceId) ||
                !credential.DeviceId.StartsWith(
                    "device:",
                    StringComparison.Ordinal
                ) ||
                !Guid.TryParseExact(
                    credential.DeviceId.Substring(7),
                    "D",
                    out id
                ) ||
                string.IsNullOrEmpty(credential.Credential) ||
                credential.Credential.Length != 43)
            {
                throw new InvalidOperationException(
                    "Invalid device credential."
                );
            }

            foreach (char c in credential.Credential)
            {
                if (!(
                    (c >= 'a' && c <= 'z') ||
                    (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') ||
                    c == '-' ||
                    c == '_'
                ))
                {
                    throw new InvalidOperationException(
                        "Invalid device credential format."
                    );
                }
            }
        }
    }
}