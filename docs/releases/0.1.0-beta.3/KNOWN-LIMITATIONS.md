# HKC StreamConnect 0.1.0-beta.3 known limitations

## HUD visibility setting

In the final update comparison, `HudVisible` was `false` in the pre-update
settings backup and `true` afterward. The other 18 of 19 HUD settings were
unchanged; all 8 filter settings and all 5 general settings were byte-for-byte
unchanged. No unintended initialization change was established by the code
review, and the available evidence does not establish a user action as the
cause. Treat this single-field difference as unexplained; do not infer that
the setting was intentionally reset.

## Build warnings

The tested Release build completed with zero errors and three `MSB3277`
assembly-reference warnings. No related exception indicators were reported
among the checks made during the final game session. This does not prove
compatibility with every game runtime or installation.

## Preview resolution coverage

Resolution and layout calculations are automated-tested, but not every preview
resolution and aspect ratio received a complete hardware acceptance.

## Backend health reporting

The automated EventSub application health check remains `UNKNOWN`. Actual
multi-account operation was accepted by the product owner; the health-check
status does not establish maximum account capacity.

## License

The existing [LICENSE](../../../LICENSE) remains authoritative. This Beta.3
package does not grant public or commercial distribution rights or add license
terms.
