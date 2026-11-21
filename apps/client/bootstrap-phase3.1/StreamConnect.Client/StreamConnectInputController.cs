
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

        public void SetMenuOpen(bool open)
        {
            if (_active == open)
                return;

            if (open)
                ActivateMenuInput();
            else
                RestoreInput();
        }

        private void ActivateMenuInput()
        {
            GameManager gameManager = GameManager.Instance;

            _previousCursorVisible = Cursor.visible;
            _previousCursorLockState = Cursor.lockState;

            _previousCursorOverride = false;
            _cursorOverrideOwned = false;

            _playerInput = null;
            _inputStateCaptured = false;

            LocalPlayerUI playerUI = LocalPlayerUI.primaryUI;

            if (playerUI != null && playerUI.playerInput != null)
            {
                _playerInput = playerUI.playerInput;
                _previousInputEnabled = _playerInput.Enabled;
                _inputStateCaptured = true;

                _playerInput.Enabled = false;
                _playerInput.ClearInputState();

                Debug.Log(
                    "[HKC StreamConnect] Player input disabled."
                );
            }
            else
            {
                Debug.LogWarning(
                    "[HKC StreamConnect] Player input unavailable."
                );
            }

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
