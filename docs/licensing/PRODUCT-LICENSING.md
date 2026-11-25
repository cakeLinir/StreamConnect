# HKC StreamConnect - Product Licensing

Status: Confirmed product decisions.
Implementation status: Planned.
Commercial release authorization: Not granted.

## Confirmed decisions

| Property | Decision |
| --- | --- |
| Rights holder | Justin Barth |
| License model | Proprietary |
| Source availability | Private / closed source |
| Distribution | Authorized sources only |
| Billing | One-time purchase |
| Purchase price | EUR 24.99 |
| License duration | Perpetual |
| License scope | One device |
| Free trial | 14 days |
| Trial start | First device registration |
| Activation | Manual |
| Device transfer | Paid |
| Updates | All future software versions included |
| Online service | Duration of product operation |
| Recurring license fees | None |

## Technical requirements

- License validation must be server-side.
- Device authentication and license entitlement are separate.
- One paid license permits one active device binding.
- Trial timestamps are authoritative server timestamps.
- Trial duration is 1209600000 milliseconds.
- Credential renewal must not invalidate a paid entitlement.
- Device transfer must preserve the original entitlement.
- Device transfer must deactivate the previous binding.
- Administrative license actions must be auditable.
- Reinstallation must not automatically grant a new trial.
- Existing sessions must respect license expiration and revocation.
- No commercial enforcement is implemented in this release.

## Unresolved decisions

- Device transfer fee.
- Device transfer exceptions and recovery procedures.
- Payment methods and payment verification procedures.
- Tax treatment and final consumer price presentation.
- Activation deadlines.
- Online service discontinuation conditions.
- Customer identification and entitlement recovery.
- Third-party licensing obligations.
- Twitch commercial integration authorization.
- Privacy and consumer protection requirements.

## Release boundaries

Release 0.1.0-beta.1 remains an internal technical beta.

The commercial license system must be implemented and
accepted separately before commercial distribution.

This specification records product decisions and
technical requirements. It is not an end-user contract
and does not establish legal compliance.
