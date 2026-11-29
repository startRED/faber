# Deliver signed webhooks to project automation

Area: Standing goal

Complete the webhook work in [the orchestration design](../../product/orchestration.md). A person
chooses a project schedule or workflow, enables its webhook, and can rotate or revoke its key. Keep
signing keys in the operating system credential store. The screen can show connection status. The
agent's tool can read that status for its own project.

Use the existing authenticated host boundary and the webhook verifier from the orchestration review
stack. Persist the replay receipt and the run claim together before dispatch. Only mapped fields reach
the prompt. Revocation invalidates in-flight deliveries, and the existing subscription and project
admission rules govern the run. Keep raw bodies and signing keys out of project files, logs and tool
responses.

Prove that a signed delivery runs once across restart, rotated or revoked keys fail, an interrupted
response can be retried, and unavailable keys fail closed. Exercise the host boundary with fake
deliveries and a fake credential store, then verify the supported operating systems. Record idle memory
and processor cost and obtain two security reviews before shipping.
