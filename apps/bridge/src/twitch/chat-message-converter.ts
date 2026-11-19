
import { z } from "zod";

import {
    ChatMessageSchema
} from "@hkc/streamconnect-shared";

import type {
    EventSubNotification
} from "./eventsub-validation.js";

const NonEmpty = z.string().min(1);

const TwitchBadge = z.object({
    set_id: NonEmpty,
    id: NonEmpty,
    info: z.string()
});

const TwitchFragment = z.object({
    type: z.enum([
        "text",
        "emote",
        "cheermote",
        "mention"
    ]),
    text: z.string(),

    emote: z.object({
        id: NonEmpty,
        emote_set_id: z.string(),
        owner_id: z.string(),
        format: z.array(z.string())
    }).nullish(),

    cheermote: z.object({
        prefix: NonEmpty,
        bits: z.number().int().nonnegative(),
        tier: z.number().int().nonnegative()
    }).nullish(),

    mention: z.object({
        user_id: NonEmpty,
        user_login: NonEmpty,
        user_name: z.string()
    }).nullish()
});

const TwitchChatEvent = z.object({
    broadcaster_user_id: NonEmpty,
    broadcaster_user_login: NonEmpty,
    broadcaster_user_name: z.string(),

    chatter_user_id: NonEmpty,
    chatter_user_login: NonEmpty,
    chatter_user_name: z.string(),

    message_id: NonEmpty,

    message: z.object({
        text: z.string(),
        fragments: z.array(TwitchFragment).max(100)
    }),

    color: z.string().nullable(),

    badges: z.array(TwitchBadge).max(50)
});

export type ConvertedChatMessage =
    z.infer<typeof ChatMessageSchema>;

export interface ConvertedEventSubChat {
    eventSubMessageId: string;
    message: ConvertedChatMessage;
}

export function convertEventSubChat(
    notification: EventSubNotification
): ConvertedEventSubChat | null {
    if (
        notification.payload.subscription.type !==
        "channel.chat.message"
    ) {
        return null;
    }

    if (
        notification.payload.subscription.version !==
        "1"
    ) {
        throw new Error(
            "Unsupported Twitch chat subscription version."
        );
    }

    const event = TwitchChatEvent.parse(
        notification.payload.event
    );

    const fragments: ConvertedChatMessage["fragments"] =
        event.message.fragments.map(fragment => {
            switch (fragment.type) {
                case "text":
                    return {
                        type: "text",
                        text: fragment.text
                    };

                case "emote":
                    if (!fragment.emote) {
                        throw new Error(
                            "Twitch emote fragment has no emote data."
                        );
                    }

                    return {
                        type: "emote",
                        text: fragment.text,
                        emoteId: fragment.emote.id,
                        emoteSetId:
                            fragment.emote.emote_set_id,
                        ownerId:
                            fragment.emote.owner_id,
                        format:
                            fragment.emote.format
                    };

                case "cheermote":
                    if (!fragment.cheermote) {
                        throw new Error(
                            "Twitch cheermote fragment has no cheermote data."
                        );
                    }

                    return {
                        type: "cheermote",
                        text: fragment.text,
                        prefix:
                            fragment.cheermote.prefix,
                        bits:
                            fragment.cheermote.bits,
                        tier:
                            fragment.cheermote.tier
                    };

                case "mention":
                    if (!fragment.mention) {
                        throw new Error(
                            "Twitch mention fragment has no mention data."
                        );
                    }

                    return {
                        type: "mention",
                        text: fragment.text,
                        userId:
                            fragment.mention.user_id,
                        userLogin:
                            fragment.mention.user_login,
                        userDisplayName:
                            fragment.mention.user_name
                    };
            }
        });

    const message = ChatMessageSchema.parse({
        twitchMessageId: event.message_id,

        channel: {
            id: event.broadcaster_user_id,
            login: event.broadcaster_user_login,
            displayName: event.broadcaster_user_name
        },

        author: {
            id: event.chatter_user_id,
            login: event.chatter_user_login,
            displayName: event.chatter_user_name
        },

        text: event.message.text,

        fragments,

        badges: event.badges.map(badge => ({
            setId: badge.set_id,
            id: badge.id,
            info: badge.info
        })),

        color: event.color,

        sentAt:
            notification.metadata.message_timestamp
    });

    return {
        eventSubMessageId:
            notification.metadata.message_id,

        message
    };
}
