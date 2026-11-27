using System;
using System.Collections.Generic;
using System.Globalization;

namespace HKC.StreamConnect.Client
{
    internal struct StreamConnectHudBounds
    {
        public readonly float X;
        public readonly float Y;
        public readonly float Width;
        public readonly float Height;

        public StreamConnectHudBounds(
            float x,
            float y,
            float width,
            float height)
        {
            X = x;
            Y = y;
            Width = width;
            Height = height;
        }
    }

    internal struct StreamConnectLayoutPercentages
    {
        public readonly int X;
        public readonly int Y;
        public readonly int Width;

        public StreamConnectLayoutPercentages(
            int x,
            int y,
            int width)
        {
            X = x;
            Y = y;
            Width = width;
        }
    }

    internal struct StreamConnectPositionPercentages
    {
        public readonly int X;
        public readonly int Y;

        public StreamConnectPositionPercentages(int x, int y)
        {
            X = x;
            Y = y;
        }
    }

    internal struct StreamConnectResolution
    {
        public readonly int Width;
        public readonly int Height;

        public StreamConnectResolution(int width, int height)
        {
            Width = width;
            Height = height;
        }
    }

    internal struct StreamConnectUiLayout
    {
        public readonly float Scale;
        public readonly float X;
        public readonly float Y;
        public readonly float Width;
        public readonly float Height;
        public readonly bool ShowResolutionWarning;

        public StreamConnectUiLayout(
            float scale,
            float x,
            float y,
            float width,
            float height,
            bool showResolutionWarning)
        {
            Scale = scale;
            X = x;
            Y = y;
            Width = width;
            Height = height;
            ShowResolutionWarning = showResolutionWarning;
        }
    }

    internal struct StreamConnectMigratedSettings
    {
        public readonly int XPercent;
        public readonly int YPercent;
        public readonly int WidthPercent;
        public readonly int MaxMessages;
        public readonly int MessageLifetimeSeconds;

        public StreamConnectMigratedSettings(
            int xPercent,
            int yPercent,
            int widthPercent,
            int maxMessages,
            int messageLifetimeSeconds)
        {
            XPercent = xPercent;
            YPercent = yPercent;
            WidthPercent = widthPercent;
            MaxMessages = maxMessages;
            MessageLifetimeSeconds = messageLifetimeSeconds;
        }
    }

    internal sealed class StreamConnectChatMessage
    {
        public string ChannelName;
        public string UserLogin;
        public string UserDisplayName;
        public string Text;
        public float ReceivedAt;
    }

    internal static class StreamConnectClientLogic
    {
        public const int MinimumUiScalePercent = 75;
        public const int MaximumUiScalePercent = 200;
        public const int UiScaleStepPercent = 5;
        public const int MaximumPreviewDimension = 16384;
        public const int PreviewModeAutomatic = 0;
        public const int PreviewModePreset = 1;
        public const int PreviewModeCustom = 2;

        public static readonly StreamConnectResolution[] StandardPreviewResolutions =
        {
            new StreamConnectResolution(1280, 720),
            new StreamConnectResolution(1366, 768),
            new StreamConnectResolution(1920, 1080),
            new StreamConnectResolution(1920, 1200),
            new StreamConnectResolution(2560, 1080),
            new StreamConnectResolution(2560, 1440),
            new StreamConnectResolution(3440, 1440),
            new StreamConnectResolution(3840, 2160),
            new StreamConnectResolution(5120, 1440),
            new StreamConnectResolution(1080, 1920),
            new StreamConnectResolution(7680, 4320)
        };

        public static StreamConnectHudBounds CalculateHudBounds(
            float screenWidth,
            float screenHeight,
            int xPercent,
            int yPercent,
            int widthPercent,
            int heightPercent)
        {
            if (screenWidth <= 0f || screenHeight <= 0f)
                return new StreamConnectHudBounds(0f, 0f, 0f, 0f);

            float width = Clamp(
                screenWidth * Clamp(widthPercent, 15, 80) / 100f,
                1f,
                screenWidth
            );
            float height = Clamp(
                screenHeight * Clamp(heightPercent, 10, 80) / 100f,
                1f,
                screenHeight
            );
            float x = Clamp(
                (screenWidth - width) * Clamp(xPercent, 0, 100) / 100f,
                0f,
                screenWidth - width
            );
            float y = Clamp(
                (screenHeight - height) * Clamp(yPercent, 0, 100) / 100f,
                0f,
                screenHeight - height
            );

            return new StreamConnectHudBounds(
                x,
                y,
                width,
                height
            );
        }

        public static StreamConnectUiLayout CalculateSettingsWindowLayout(
            int screenWidth,
            int screenHeight,
            int uiScalePercent)
        {
            float safeWidth = Math.Max(1, screenWidth);
            float safeHeight = Math.Max(1, screenHeight);
            float availableWidth = Math.Max(1f, safeWidth - 24f);
            float availableHeight = Math.Max(1f, safeHeight - 24f);
            float requestedScale = Clamp(
                uiScalePercent,
                MinimumUiScalePercent,
                MaximumUiScalePercent
            ) / 100f;
            float fitScale = Math.Min(
                availableWidth / 240f,
                availableHeight / 200f
            );
            float scale = Math.Max(
                0.01f,
                Math.Min(requestedScale, fitScale)
            );
            float logicalScreenWidth = safeWidth / scale;
            float logicalScreenHeight = safeHeight / scale;

            float width = Math.Min(900f, availableWidth / scale);
            float height = Math.Min(720f, availableHeight / scale);
            if (width < 240f || height < 200f)
            {
                return new StreamConnectUiLayout(
                    scale,
                    0f,
                    0f,
                    logicalScreenWidth,
                    logicalScreenHeight,
                    true
                );
            }

            return new StreamConnectUiLayout(
                scale,
                (logicalScreenWidth - width) / 2f,
                (logicalScreenHeight - height) / 2f,
                width,
                height,
                false
            );
        }

        public static StreamConnectHudBounds FitPreviewCanvas(
            float areaX,
            float areaY,
            float areaWidth,
            float areaHeight,
            int resolutionWidth,
            int resolutionHeight)
        {
            if (areaWidth <= 0f ||
                areaHeight <= 0f ||
                !IsValidPreviewResolution(
                    resolutionWidth,
                    resolutionHeight
                ))
            {
                return new StreamConnectHudBounds(
                    areaX,
                    areaY,
                    0f,
                    0f
                );
            }

            double scale = Math.Min(
                areaWidth / (double)resolutionWidth,
                areaHeight / (double)resolutionHeight
            );
            float width = (float)(resolutionWidth * scale);
            float height = (float)(resolutionHeight * scale);

            return new StreamConnectHudBounds(
                areaX + (areaWidth - width) / 2f,
                areaY + (areaHeight - height) / 2f,
                width,
                height
            );
        }

        public static bool IsValidPreviewResolution(
            int width,
            int height)
        {
            return width > 0 &&
                height > 0 &&
                width <= MaximumPreviewDimension &&
                height <= MaximumPreviewDimension;
        }

        public static bool IsValidUiScalePercent(int value)
        {
            return value >= MinimumUiScalePercent &&
                value <= MaximumUiScalePercent &&
                (value - MinimumUiScalePercent) % UiScaleStepPercent == 0;
        }

        public static bool TryParseBoundedInteger(
            string text,
            int minimum,
            int maximum,
            int step,
            out int value)
        {
            value = 0;
            if (step <= 0 || minimum > maximum)
                return false;

            int parsed;
            if (!int.TryParse(
                    text,
                    NumberStyles.Integer,
                    CultureInfo.InvariantCulture,
                    out parsed) ||
                parsed < minimum ||
                parsed > maximum ||
                (parsed - minimum) % step != 0)
            {
                return false;
            }

            value = parsed;
            return true;
        }

        public static string FormatAspectRatio(int width, int height)
        {
            if (!IsValidPreviewResolution(width, height))
                return "unbekannt";

            int divisor = GreatestCommonDivisor(width, height);
            return (width / divisor) + ":" + (height / divisor);
        }

        public static StreamConnectPositionPercentages
            MigratePositionPercentages(
                int xPercent,
                int yPercent,
                int widthPercent,
                int heightPercent)
        {
            int boundedWidth = Clamp(widthPercent, 15, 80);
            int boundedHeight = Clamp(heightPercent, 10, 80);
            int availableXPercent = 100 - boundedWidth;
            int availableYPercent = 100 - boundedHeight;

            int legacyXPercent = Clamp(xPercent, 0, availableXPercent);
            int legacyYPercent = Clamp(yPercent, 0, availableYPercent);

            return new StreamConnectPositionPercentages(
                Clamp(
                    (int)Math.Round(
                        legacyXPercent * 100d / availableXPercent
                    ),
                    0,
                    100
                ),
                Clamp(
                    (int)Math.Round(
                        legacyYPercent * 100d / availableYPercent
                    ),
                    0,
                    100
                )
            );
        }

        public static StreamConnectLayoutPercentages MigrateLegacyLayout(
            int x,
            int y,
            int width,
            int screenWidth,
            int screenHeight)
        {
            if (screenWidth <= 0)
                throw new ArgumentOutOfRangeException("screenWidth");
            if (screenHeight <= 0)
                throw new ArgumentOutOfRangeException("screenHeight");

            return new StreamConnectLayoutPercentages(
                Clamp(
                    (int)Math.Round(x * 100d / screenWidth),
                    0,
                    100
                ),
                Clamp(
                    (int)Math.Round(y * 100d / screenHeight),
                    0,
                    100
                ),
                Clamp(
                    (int)Math.Round(width * 100d / screenWidth),
                    15,
                    80
                )
            );
        }

        public static StreamConnectMigratedSettings MigrateLegacySettings(
            int x,
            int y,
            int width,
            int maximumMessages,
            int messageLifetimeSeconds,
            int screenWidth,
            int screenHeight)
        {
            StreamConnectLayoutPercentages layout =
                MigrateLegacyLayout(
                    x,
                    y,
                    width,
                    screenWidth,
                    screenHeight
                );

            return new StreamConnectMigratedSettings(
                layout.X,
                layout.Y,
                layout.Width,
                Clamp(maximumMessages, 1, 20),
                MigrateMessageLifetime(messageLifetimeSeconds)
            );
        }

        public static bool ShouldFilterMessage(
            bool hideCommands,
            string[] commandPrefixes,
            bool hideBots,
            string[] botUsers,
            string[] blockedUsers,
            string[] blockedTerms,
            bool matchWholeWords,
            string userLogin,
            string message)
        {
            string login = userLogin ?? string.Empty;
            string text = message ?? string.Empty;

            if (hideCommands)
            {
                string beginning = text.TrimStart();

                if (StartsWithAny(
                    beginning,
                    commandPrefixes
                ))
                {
                    return true;
                }
            }

            if (ContainsUser(botUsers, login) &&
                hideBots)
            {
                return true;
            }

            if (ContainsUser(blockedUsers, login))
                return true;

            if (ContainsAnyTerm(
                blockedTerms,
                text,
                matchWholeWords
            ))
            {
                return true;
            }

            return false;
        }

        public static void AddVisibleMessage(
            List<StreamConnectChatMessage> messages,
            StreamConnectChatMessage message,
            int maximum,
            int lifetimeSeconds,
            bool resetTimerOnNewMessage,
            float now)
        {
            if (messages == null)
                throw new ArgumentNullException("messages");
            if (message == null)
                throw new ArgumentNullException("message");

            RemoveExpiredMessages(messages, lifetimeSeconds, now);

            if (resetTimerOnNewMessage)
            {
                foreach (StreamConnectChatMessage existing in messages)
                    existing.ReceivedAt = now;
            }

            message.ReceivedAt = now;
            messages.Add(message);

            int boundedMaximum = Clamp(maximum, 1, 20);
            while (messages.Count > boundedMaximum)
                messages.RemoveAt(0);
        }

        public static bool TryAddVisibleMessage(
            List<StreamConnectChatMessage> messages,
            StreamConnectChatMessage message,
            int maximum,
            int lifetimeSeconds,
            bool resetTimerOnNewMessage,
            float now,
            bool hideCommands,
            string[] commandPrefixes,
            bool hideBots,
            string[] botUsers,
            string[] blockedUsers,
            string[] blockedTerms,
            bool matchWholeWords)
        {
            if (message == null)
                throw new ArgumentNullException("message");

            if (ShouldFilterMessage(
                hideCommands,
                commandPrefixes,
                hideBots,
                botUsers,
                blockedUsers,
                blockedTerms,
                matchWholeWords,
                message.UserLogin,
                message.Text
            ))
            {
                return false;
            }

            AddVisibleMessage(
                messages,
                message,
                maximum,
                lifetimeSeconds,
                resetTimerOnNewMessage,
                now
            );
            return true;
        }

        public static void RemoveExpiredMessages(
            List<StreamConnectChatMessage> messages,
            int lifetimeSeconds,
            float now)
        {
            if (lifetimeSeconds <= 0)
                return;

            for (int i = messages.Count - 1; i >= 0; i--)
            {
                if (now - messages[i].ReceivedAt >= lifetimeSeconds)
                    messages.RemoveAt(i);
            }
        }

        private static bool StartsWithAny(
            string text,
            string[] prefixes)
        {
            if (prefixes == null)
                return false;

            foreach (string prefix in prefixes)
            {
                if (!string.IsNullOrWhiteSpace(prefix) &&
                    text.StartsWith(
                        prefix.Trim(),
                        StringComparison.OrdinalIgnoreCase
                    ))
                {
                    return true;
                }
            }

            return false;
        }

        private static bool ContainsUser(
            string[] users,
            string login)
        {
            if (users == null || string.IsNullOrWhiteSpace(login))
                return false;

            foreach (string user in users)
            {
                if (!string.IsNullOrWhiteSpace(user) &&
                    string.Equals(
                        user.Trim(),
                        login.Trim(),
                        StringComparison.OrdinalIgnoreCase
                    ))
                {
                    return true;
                }
            }

            return false;
        }

        private static bool ContainsAnyTerm(
            string[] terms,
            string text,
            bool wholeWords)
        {
            if (terms == null || string.IsNullOrEmpty(text))
                return false;

            foreach (string term in terms)
            {
                if (string.IsNullOrWhiteSpace(term))
                    continue;

                if (ContainsTerm(text, term.Trim(), wholeWords))
                    return true;
            }

            return false;
        }

        private static bool ContainsTerm(
            string text,
            string term,
            bool wholeWords)
        {
            int index = 0;

            while (index <= text.Length - term.Length)
            {
                int found = text.IndexOf(
                    term,
                    index,
                    StringComparison.OrdinalIgnoreCase
                );

                if (found < 0)
                    return false;

                int end = found + term.Length;

                if (!wholeWords ||
                    ((found == 0 || !IsWordCharacter(text[found - 1])) &&
                     (end == text.Length || !IsWordCharacter(text[end]))))
                {
                    return true;
                }

                index = found + 1;
            }

            return false;
        }

        private static bool IsWordCharacter(char value)
        {
            return char.IsLetterOrDigit(value) || value == '_';
        }

        private static int MigrateMessageLifetime(int previous)
        {
            int[] choices = { 10, 30, 60, 120 };
            int selected = choices[0];
            int distance = Math.Abs(previous - selected);

            foreach (int choice in choices)
            {
                int nextDistance = Math.Abs(previous - choice);
                if (nextDistance < distance)
                {
                    selected = choice;
                    distance = nextDistance;
                }
            }

            return selected;
        }

        private static int Clamp(int value, int minimum, int maximum)
        {
            return Math.Max(minimum, Math.Min(maximum, value));
        }

        private static int GreatestCommonDivisor(int left, int right)
        {
            while (right != 0)
            {
                int remainder = left % right;
                left = right;
                right = remainder;
            }

            return left;
        }

        private static float Clamp(
            float value,
            float minimum,
            float maximum)
        {
            return Math.Max(minimum, Math.Min(maximum, value));
        }
    }
}
