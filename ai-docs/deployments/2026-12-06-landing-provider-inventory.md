# Landing provider inventory

- Task ID: `2026-12-06-landing-provider-inventory`.
- Scope: display the providers and cloud connection variants documented in the README on the landing page.
- Affected target: Web, delivered with the coordinated release cohort.
- Dependencies: ordinary release qualification and the existing deployment registry; no migration or configuration change.

| Environment | Status    | Actual version | Next step                                                                          |
| ----------- | --------- | -------------- | ---------------------------------------------------------------------------------- |
| Staging     | `pending` | Not verified   | Deploy the qualified Web build and check wrapping and logos on desktop and mobile. |
| Production  | `pending` | Not verified   | Roll out the qualified build and verify the public landing page.                   |

Availability remains dependent on deployment configuration. The existing provider-details link describes connection methods. Roll back to the prior compatible Web image if the display is incorrect.
