using System;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class ModEntry : IModApi
    {
        public void InitMod(Mod _modInstance)
        {
            try
            {
                var hudObject = new GameObject("HKC_StreamConnect_HUD");
                UnityEngine.Object.DontDestroyOnLoad(hudObject);
                hudObject.AddComponent<StreamConnectHud>();
                hudObject.AddComponent<StreamConnectGatewayClient>();
                hudObject.AddComponent<StreamConnectInputController>();
                hudObject.AddComponent<StreamConnectMenu>();

                Debug.Log("[HKC StreamConnect] HUD initialized: " + ClientVersion.Value);
            }
            catch (Exception ex)
            {
                Debug.LogError("[HKC StreamConnect] HUD initialization failed: " + ex);
                throw;
            }
        }
    }
}
