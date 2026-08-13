# ha-ai

Home Assistant integrations that turn external data into compact dashboard
cards. The project is written in TypeScript for Bun and publishes data over
MQTT.

## Integrations

### Wilma school calendar

The current integration pulls school data from [Wilma](https://www.wilm.ai/)
and prepares a compact view for a kitchen wall display, such as a Shelly Wall
Display X2i.

- Downloads schedules, exams, homework, teacher messages, and school news
- Infers each homework deadline from the next lesson in that subject
- Summarizes new or changed messages and reuses cached summaries
- Builds a concise calendar with OpenAI GPT-5.6 Luna by default, with Gemini
  available as an alternative
- Publishes Markdown cards to Home Assistant over MQTT
- Leaves the previous output in place if Wilma or the model returns incomplete
  data

## Installation

### 1. Clone and configure

```bash
git clone <repo>
cd ha-ai

# Copy configuration templates
cp .env.example .env
cp config/config.example.yaml config/config.yaml

# Edit .env: OPENAI_API_KEY, MQTT settings
# Edit config/config.yaml: children's names, school context, and LLM provider/model
chmod 600 .env config/config.yaml
chmod 700 config data 2>/dev/null || true
```

### 2. Build the Docker image

```bash
docker compose build
```

### 3. Log in to Wilma (one-time setup)

```bash
# Run interactive login
docker compose run --rm -it ha-ai bunx --bun @wilm-ai/wilma-cli@1.6.0

# Select tenant, enter username/password
# Credentials are saved to a Docker named volume (wilmai-config)
```

### 4. Test the setup

```bash
docker compose run --rm ha-ai
```

### 5. Set up cron

```bash
# Schedule: every hour from 6:00 to 22:00
crontab -e
# Add the following line:
0 6-22 * * * cd /path/to/ha-ai && docker compose run --rm ha-ai >> /var/log/ha-ai-wilma.log 2>&1
```

### 6. Configure the Home Assistant dashboard

Copy the Lovelace YAML from `ha_config/wilma_dashboard.yaml` to your dashboard's
raw editor.

This dashboard requires:

- [Card-mod](https://github.com/thomasloven/lovelace-card-mod) (install via
  HACS)

## Local development

```bash
# Install dependencies
bun install

# Run Wilma integration
bun run src/integrations/wilma/index.ts

# Format, lint, type-check, and test
bun run check

# Dependency vulnerability audit
bun audit
```

## Environment variables

| Variable         | Required                  | Description                                 |
| ---------------- | ------------------------- | ------------------------------------------- |
| `OPENAI_API_KEY` | When provider is `openai` | OpenAI API key                              |
| `GEMINI_API_KEY` | When provider is `gemini` | Google Gemini API key                       |
| `MQTT_HOST`      |                           | MQTT broker address (default: localhost)    |
| `MQTT_PORT`      |                           | MQTT port (default: 1883)                   |
| `MQTT_USERNAME`  | Broker-dependent          | MQTT username                               |
| `MQTT_PASSWORD`  | Broker-dependent          | MQTT password                               |
| `DATA_DIR`       |                           | Data directory path (default: ./data/wilma) |
| `CONFIG_PATH`    |                           | Explicit YAML configuration path            |
| `WILMA_FETCH_TIMEOUT_MS` |                  | Per-student hard timeout (default: 120000)  |

## LLM configuration

OpenAI GPT-5.6 Luna is the default. Configure the provider and model in
`config/config.yaml`:

```yaml
integrations:
  wilma:
    llm:
      provider: openai
      model: gpt-5.6-luna
```

To keep using Gemini, set `provider: gemini`, choose a Gemini model, and provide
`GEMINI_API_KEY`. Legacy configs containing only a `gemini-*` model continue to
work, but log a reminder to add the provider explicitly.

Each run prints one usage line covering both message preprocessing and final
calendar generation:

```text
LLM usage: 7 calls | input 18,430 (4,096 cached, 0 cache-write) | output 2,185 (1,210 reasoning) | estimated list-price cost $0.006300 USD
```

The cost is an estimate based on public USD list prices, not an invoice total.
It does not account for free tiers, credits, discounts, taxes, or provider
retries that return no usage data. Failed and unmetered calls are listed as
excluded. Unknown models still show token usage, but need a price override for
a cost estimate.

The built-in catalog covers the default OpenAI and Gemini models. Rates for the
active model can also be set in the config, which is useful for private models
or price changes that have not reached the catalog yet:

```yaml
integrations:
  wilma:
    llm:
      provider: openai
      model: private-model
      pricing:
        input_per_million_usd: 1.00
        cached_input_per_million_usd: 0.10 # Optional; defaults to input rate
        cache_write_input_per_million_usd: 1.25 # Optional; defaults to input rate
        output_per_million_usd: 6.00
        long_context: # Optional
          threshold_tokens: 272000
          input_multiplier: 2
          output_multiplier: 1.5
```

Built-in prices live in `src/lib/llm-pricing.ts`. When changing a rate, update
the matching `sourceUrl` and `verifiedAt` values too. Rates older than 90 days
produce a warning but do not stop the run. The application never fetches prices
at runtime.

Recent Wilma messages are summarized individually. Valid summaries are cached
under `DATA_DIR/message_summary_cache`, so subsequent runs call the LLM only for
new messages before generating the final calendar. If preprocessing fails, the
raw message is used for that run and preprocessing is retried later.

The application sends message, news, exam, and school-context data to the
configured LLM provider. Runtime data and caches contain children's school data;
the application writes them with owner-only permissions and prunes source and
summary cache files according to `behavior.cache_retention_days` (120 by
default). Full prompt/response debug files are disabled by default and can be
enabled explicitly with `behavior.debug_output: true`.

## Student school context

Add optional grade, group, and free-form details to each student so shared
messages and news aimed explicitly at other children can be left out:

```yaml
integrations:
  wilma:
    students:
      - id: child1
        name: Child 1
        wilma_student: "12345" # Wilma student number or unique name
        school_context:
          grade: "5"
          groups:
            - "5A"
            - "A2 German"
          notes: "Attends the afternoon club"
```

Grade and group names are strings, so they can follow the school's own naming.
The filter drops only notices that clearly target another audience; school-wide
and ambiguous notices stay visible. Changing the context invalidates the
affected summaries and calendar automatically, so there is no need to clear the
cache by hand.

Student `id` values are stable local identifiers used in filenames, MQTT topics,
and Home Assistant entity IDs. They must contain lowercase letters, digits,
underscores, or hyphens and must be unique. Use `wilma_student` when the Wilma
student number/name differs from that local ID.

## Operational behavior

Each student's data is fetched in a separate process with a hard timeout. If one
student fails, the others are still processed, but the command exits non-zero so
cron or monitoring can report the problem. A lock in `DATA_DIR` prevents runs
from overlapping. When a student is removed from the config, their retained
MQTT topics and local generated files are cleared after the next successful
broker connection.

Run all local checks with `bun run check`; CI also runs `bun audit`.

## Licenses and disclaimer

This project uses the [wilm.ai](https://wilm.ai/) client library to fetch Wilma
data and its CLI for the one-time interactive login.
