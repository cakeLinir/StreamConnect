
using System.Collections.Generic;
using UnityEngine;

namespace HKC.StreamConnect.Client
{
    public sealed class StreamConnectInputController : MonoBehaviour
    {
        private bool _active;

        private bool _previousCursorVisible;
        private CursorLockMode _previousCursorLockState;

        private bool _previousCursorOverride;
        private bool _cursorOverrideOwned;

        private PlayerActionsLocal _playerInput;
        private bool _previousInputEnabled;
        private bool _inputStateCaptured;

        private GUIWindowManager _windowManager;
        private bool _previousWindowInputLocked;
        private bool _windowInputLockCaptured;

        private readonly List<UICamera> _uiCameras =
            new List<UICamera>();
        private readonly List<bool> _previousUiCameraStates =
            new List<bool>();

        public void SetMenuOpen(bool open)
        {
            if (_active == open)
                return;

            if (open)
                ActivateMenuInput();
            else
                RestoreInput();
        }

        private void Update()
        {
            if (!_active)
                return;

            GameManager gameManager = GameManager.Instance;
            CaptureWindowManagerInputLock(
                gameManager == null ? null : gameManager.windowManager
            );

            LocalPlayerUI playerUI = LocalPlayerUI.primaryUI;
            CapturePlayerInput(
                playerUI == null ? null : playerUI.playerInput
            );
            CaptureUiCameraInput();
        }

        private void ActivateMenuInput()
        {
            GameManager gameManager = GameManager.Instance;

            _previousCursorVisible = Cursor.visible;
            _previousCursorLockState = Cursor.lockState;

            _previousCursorOverride = false;
            _cursorOverrideOwned = false;

            LocalPlayerUI playerUI = LocalPlayerUI.primaryUI;
            CapturePlayerInput(
                playerUI == null ? null : playerUI.playerInput
            );
            if (!_inputStateCaptured)
            {
                Debug.LogWarning(
                    "[HKC StreamConnect] Player input unavailable."
                );
            }

            CaptureWindowManagerInputLock(
                gameManager == null ? null : gameManager.windowManager
            );
            CaptureUiCameraInput();

            if (gameManager != null)
            {
                _previousCursorOverride =
                    gameManager.GetCursorEnabledOverride();

                if (!_previousCursorOverride)
                {
                    gameManager.SetCursorEnabledOverride(true, true);
                    _cursorOverrideOwned = true;

                    Debug.Log(
                        "[HKC StreamConnect] Native cursor override enabled."
                    );
                }
                else
                {
                    Debug.LogWarning(
                        "[HKC StreamConnect] Existing cursor override detected. " +
                        "Native cursor state left unchanged."
                    );
                }
            }
            else
            {
                Debug.LogWarning(
                    "[HKC StreamConnect] GameManager unavailable."
                );
            }

            _active = true;

            LogCursorState("Menu opened");
        }

        private void RestoreInput()
        {
            if (!_active)
                return;

            _active = false;

            RestorePlayerInput();
            RestoreWindowManagerInputLock();
            RestoreUiCameraInput();

            GameManager gameManager = GameManager.Instance;

            if (_cursorOverrideOwned && gameManager != null)
            {
                gameManager.SetCursorEnabledOverride(false, false);

                Debug.Log(
                    "[HKC StreamConnect] Native cursor override released."
                );
            }

            _cursorOverrideOwned = false;

            // Only restore Unity cursor state if we did not acquire
            // the game's native cursor override.
            if (_previousCursorOverride || gameManager == null)
            {
                Cursor.lockState = _previousCursorLockState;
                Cursor.visible = _previousCursorVisible;
            }

            LogCursorState("Menu closed");
        }

        private void CapturePlayerInput(PlayerActionsLocal playerInput)
        {
            if (_inputStateCaptured &&
                ReferenceEquals(playerInput, _playerInput))
            {
                return;
            }

            RestorePlayerInput();
            if (playerInput == null)
                return;

            _playerInput = playerInput;
            _previousInputEnabled = playerInput.Enabled;
            _inputStateCaptured = true;

            playerInput.Enabled = false;
            playerInput.ClearInputState();

            Debug.Log(
                "[HKC StreamConnect] Player input disabled."
            );
        }

        private void RestorePlayerInput()
        {
            if (_inputStateCaptured && _playerInput != null)
            {
                _playerInput.ClearInputState();
                _playerInput.Enabled = _previousInputEnabled;

                Debug.Log(
                    "[HKC StreamConnect] Player input restored."
                );
            }

            _playerInput = null;
            _inputStateCaptured = false;
        }

        private void CaptureWindowManagerInputLock(
            GUIWindowManager windowManager)
        {
            if (_windowInputLockCaptured &&
                ReferenceEquals(windowManager, _windowManager))
            {
                return;
            }

            RestoreWindowManagerInputLock();
            if (windowManager == null)
                return;

            _windowManager = windowManager;
            _previousWindowInputLocked = windowManager.IsInputLocked;
            _windowInputLockCaptured = true;
            windowManager.IsInputLocked = true;
        }

        private void RestoreWindowManagerInputLock()
        {
            if (_windowInputLockCaptured && _windowManager != null)
            {
                _windowManager.IsInputLocked =
                    _previousWindowInputLocked;
            }

            _windowManager = null;
            _windowInputLockCaptured = false;
        }

        private void CaptureUiCameraInput()
        {
            UICamera[] cameras = FindObjectsOfType<UICamera>();
            foreach (UICamera camera in cameras)
            {
                if (camera == null || IsUiCameraCaptured(camera))
                    continue;

                _uiCameras.Add(camera);
                _previousUiCameraStates.Add(camera.enabled);
                camera.enabled = false;
            }
        }

        private bool IsUiCameraCaptured(UICamera camera)
        {
            for (int i = 0; i < _uiCameras.Count; i++)
            {
                if (ReferenceEquals(_uiCameras[i], camera))
                    return true;
            }

            return false;
        }

        private void RestoreUiCameraInput()
        {
            for (int i = 0; i < _uiCameras.Count; i++)
            {
                UICamera camera = _uiCameras[i];
                if (camera != null)
                    camera.enabled = _previousUiCameraStates[i];
            }

            _uiCameras.Clear();
            _previousUiCameraStates.Clear();
        }

        private void LogCursorState(string phase)
        {
            GameManager gameManager = GameManager.Instance;

            string state =
                "UnityVisible=" + Cursor.visible +
                ", UnityLockState=" + Cursor.lockState +
                ", NativeOverride=" +
                (gameManager != null
                    ? gameManager.GetCursorEnabledOverride().ToString()
                    : "Unavailable");

            Debug.Log(
                "[HKC StreamConnect][CursorDiagnostic] " +
                phase + ": " + state
            );
        }

        private void OnDisable()
        {
            RestoreInput();
        }

        private void OnDestroy()
        {
            RestoreInput();
        }
    }
}
