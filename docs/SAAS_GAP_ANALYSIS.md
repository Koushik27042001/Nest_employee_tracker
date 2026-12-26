# Commercialization gaps

1. **Isolation** is the first blocker. Every imported default model, aggregation, populate, file lookup, background job and report needs a trusted database context before serving external companies. Keep new identities out of the legacy JWT audience. Never translate an owner to legacy Super Admin.
2. **Registration** requires verified ownership, replay-safe setup and a durable provisioning state. The existing invitation endpoint is administrative. Public forms must never call employee creation directly.
3. **Customer access** requires membership, current organization state, subscription checks, role grants and isolation tests for every tenant endpoint. Add organization switching, employee invitations, MFA and revocation before expanding roles.
4. **Commercial terms** are unresolved. The attachment chooses hybrid pricing and seven trial days. Illustrative per-seat prices do not establish approved package prices, included seats, overages or tax rules. Do not take payments on that basis.
5. **Operations** need backup and restore evidence, migration rehearsals, queue monitoring, a verified provider configuration, organization-specific retention, document access tests and incident ownership. No production credentials or records were inspected for validation.
