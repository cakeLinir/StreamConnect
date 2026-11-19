import type {
    ChatBadge,
    ChatFragment,
    IsoDateTime,
    TwitchChannelIdentity,
    TwitchUserIdentity
} from "./common.js";

export interface ChatMessage {
    /**
     * Original Twitch chat message ID from event.message_id.
     * This is not the EventSub delivery ID.
     */
    twitchMessageId: string;

    channel: TwitchChannelIdentity;
    author: TwitchUserIdentity;

    text: string;
    fragments: ChatFragment[];

    badges: ChatBadge[];
    color: string | null;

    sentAt: IsoDateTime;
}
