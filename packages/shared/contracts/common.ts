export type IsoDateTime = string;

export interface TwitchChannelIdentity {
    id: string;
    login: string;
    displayName: string;
}

export interface TwitchUserIdentity {
    id: string;
    login: string;
    displayName: string;
}

export interface ChatBadge {
    setId: string;
    id: string;
    info: string;
}

export interface ChatTextFragment {
    type: "text";
    text: string;
}

export interface ChatEmoteFragment {
    type: "emote";
    text: string;
    emoteId: string;
    emoteSetId: string;
    ownerId: string;
    format: string[];
}

export interface ChatCheermoteFragment {
    type: "cheermote";
    text: string;
    prefix: string;
    bits: number;
    tier: number;
}

export interface ChatMentionFragment {
    type: "mention";
    text: string;
    userId: string;
    userLogin: string;
    userDisplayName: string;
}

export type ChatFragment =
    | ChatTextFragment
    | ChatEmoteFragment
    | ChatCheermoteFragment
    | ChatMentionFragment;
