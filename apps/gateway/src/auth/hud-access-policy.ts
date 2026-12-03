import type { DeviceStore } from "./device-store.js";
import type { HudTicketIdentity } from "./hud-ticket-store.js";
import type {
    ChannelAuthorizationStore
} from "./channel-authorization-store.js";
import type {
    ChannelRegistryStore
} from "./channel-registry-store.js";

export class HudAccessPolicy {
    constructor(
        private readonly devices?: DeviceStore,
        private readonly authorizations?: ChannelAuthorizationStore,
        private readonly registry?: ChannelRegistryStore,
        private readonly betaAllowedDeviceIds?: Pick<ReadonlySet<string>, "has">
    ) {}

    isIdentityActive(identity: HudTicketIdentity): boolean {

        if (
            this.betaAllowedDeviceIds !== undefined &&
            (
                identity.kind !== "device" ||
                !this.betaAllowedDeviceIds.has(
                    identity.recipientId
                )
            )
        ) {
            return false;
        }
        if (identity.kind === "device") {
            return (
                identity.recipientId === identity.streamerId &&
                this.devices?.isActive(identity.recipientId) === true
            );
        }

        // Device identities cannot enter through legacy tickets.
        return (
            !identity.recipientId.startsWith("device:") &&
            !identity.streamerId.startsWith("device:")
        );
    }

    canAccessChannel(
        identity: HudTicketIdentity,
        channelId: string
    ): boolean {
        if (
            typeof channelId !== "string" ||
            channelId.trim().length === 0 ||
            channelId.length > 128 ||
            !this.isIdentityActive(identity) ||
            this.registry?.isPublic(channelId) !== true
        ) {
            return false;
        }

        if (identity.kind === "device") {
            return true;
        }

        return this.authorizations?.isAuthorized(
            identity.recipientId,
            channelId
        ) === true;
    }

    validateSelection(
        identity: HudTicketIdentity,
        channelIds: readonly string[]
    ): boolean {
        return (
            this.isIdentityActive(identity) &&
            channelIds.length <= 100 &&
            channelIds.every(channelId =>
                this.canAccessChannel(identity, channelId)
            )
        );
    }
}