# API auto-detection — corrected rules (2026-11-28)

> These rules were verified against the trial and corrected after the
> first auto-detect build. The trial had two errors: it treated every
> `sk-` key as ChatGPT, and it listed Veo as a pasteable key type.
> Both are wrong. Implement the rules below in the real app.

## Detection order — check long prefixes FIRST

| Order | Pattern | Result | Confidence |
|---|---|---|---|
| 1 | `sk-ant-api03-…` / `sk-ant-admin01-…` | Claude | High |
| 2 | `sk_` + 48 hex chars | ElevenLabs | High |
| 3 | `AIza` + ~35 chars (total ~39) | Gemini (legacy AI Studio key) | High for legacy keys |
| 4 | `sk-proj-…` / `sk-svcacct-…` / `sk-admin-…` | OpenAI (ChatGPT) | High |
| 5 | `gsk_…` | Groq | High |
| 6 | `sk-or-…` | OpenRouter | High |
| 7 | `pplx-…` | Perplexity | High |
| 8 | `xai-…` | Grok (xAI) | High |
| 9 | `r8_…` | Replicate | High |
| 10 | remaining `sk-…` | **"Maybe ChatGPT / DeepSeek / other"** | **Medium — never hard-lock to ChatGPT** |
| 11 | `ark…` | "Maybe BytePlus ModelArk (Seedance)" | Medium — ask region |
| 12 | no match | "Not recognised — choose manually" | — |

Notes:

- Generic `sk-` is **NOT** always ChatGPT. OpenAI uses `sk-proj-` /
  `sk-svcacct-` / `sk-admin-` and legacy `sk-`; DeepSeek also uses `sk-`,
  as do many other providers. A generic `sk-` key must be labelled
  "Maybe ChatGPT / DeepSeek / other", medium confidence, with manual
  override + confirmation via the Check button. Never hard-lock it.
- Gemini: `AIza` (~39 chars) is high-confidence only for legacy AI
  Studio keys. From 2026-05-28, new Gemini keys are auth keys bound to
  a service account and Google has not published their format — a key
  not starting with `AIza` can still be a valid Gemini key. Suggest
  "maybe Gemini" for `AIza`, otherwise "Not clear — choose manually"
  and rely on the Check result.
- Seedance has no common key format: BytePlus ModelArk new keys start
  with `ark`, old keys are 8 hex chars, third-party gateways use `sk-bp-`.
  Do not conclude Seedance from a prefix alone; ask "Is your Seedance
  provider BytePlus ModelArk or another gateway?" and save region/project.
- **Veo has NO pasteable key.** Veo 3.1 preview on the Gemini API was
  shut down 2026-10-22; Veo 3.1 GA is Google Cloud only, authenticated
  by project/service account, not an AI Studio key. An `AIza` key does
  not unlock Veo. Do NOT list "Veo" as a detectable/pasteable key type.
  Label Gemini → script writing + Omni video; Veo (Google Cloud) →
  needs separate Cloud setup, no key pasted here.

## Behaviour after detection

- Show the detection result with reason + confidence; auto-select the
  provider chip, but always allow manual override.
- After adding, list each API: name, masked key, checked/usable status,
  with Re-check / Change key / Delete key per API, saved persistently.
- **No duplicate keys:** pasting an already-added key reports
  "Key này đã thêm rồi" and scrolls to that row.
- After Check, show the **usable models**, not just "key is correct".
- Custom / other API: user names the API, pastes its key (+ endpoint
  if needed); saved / checked / listed like built-ins. Unknown keys
  must still be addable, never blocked.
