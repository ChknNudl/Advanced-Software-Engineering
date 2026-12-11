# MarkSync Task 5: Semantic Auditor Design & CRDT Injection Contract

## 1. Purpose and Scope

The **Semantic Auditor** is a context-aware AI agent for MarkSync that uses a Large Language Model (LLM) to inspect Markdown documents semantically rather than relying on simple string matching or regular expressions.

It evaluates a document across three semantic audit areas:

1. **Exposed secrets, credentials, or PII** (for example, API keys, tokens, passwords, private keys, or personal contact details).
2. **Missing required ADR sections** (when a document is an Architecture Decision Record or architectural decision note missing standard sections such as `Context`, `Decision`, `Status`, or `Consequences`).
3. **Risky or non-inclusive wording** (language that is non-inclusive or introduces operational/security risk in technical documentation).

### Provider & No-Key Local Mode

- When `OPENAI_API_KEY` and `OPENAI_MODEL` are provided via environment variables, the backend calls the configured LLM provider and requests structured output matching the schema below.
- When no API key is configured (such as during local development without a paid key or automated test runs), the backend uses a deterministic local/mock semantic evaluator that still returns structured JSON matching the **exact same schema**, passes through the **exact same server-side validator**, and uses the **exact same Yjs injection path**.
- API keys and secrets are never hardcoded in source code or committed to Git.

## 2. Structured Output JSON Schema

The model/provider output must parse to a JSON object with this exact shape:

```json
{
  "$schema": "[https://json-schema.org/draft/2020-12/schema](https://json-schema.org/draft/2020-12/schema)",
  "type": "object",
  "additionalProperties": false,
  "required": ["overallSummary", "findings"],
  "properties": {
    "overallSummary": {
      "type": "string",
      "minLength": 1,
      "maxLength": 240
    },
    "findings": {
      "type": "array",
      "maxItems": 10,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["category", "severity", "summary", "recommendation"],
        "properties": {
          "category": {
            "type": "string",
            "enum": [
              "secret_or_pii",
              "missing_adr_section",
              "risky_or_non_inclusive"
            ]
          },
          "severity": {
            "type": "string",
            "enum": ["high", "medium", "low"]
          },
          "summary": {
            "type": "string",
            "minLength": 1,
            "maxLength": 160
          },
          "recommendation": {
            "type": "string",
            "minLength": 1,
            "maxLength": 240
          }
        }
      }
    }
  }
}
```
