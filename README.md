# ha-ai

LLM-powered Home Assistant integrations. A modular TypeScript/Bun platform that
fetches data from various sources, processes it with an LLM, and publishes the
results to Home Assistant via MQTT.

## Integrations

### Wilma - School Data

Fetches children's school data from [Wilma](https://www.wilm.ai/) and generates
a condensed view for a kitchen wall display (e.g., Shelly Wall Display X2i).

**What it does:**

- Fetches schedules, exams, homework, full messages, and full news articles from Wilma
- Calculates homework deadlines based on the schedule
- Incrementally summarizes new teacher messages and caches the compact results
- Generates a concise calendar using OpenAI GPT-5.6 Luna by default
- Can use Gemini instead through configuration
- Publishes the result to Home Assistant as Markdown cards via MQTT
- Keeps the last known good output when any Wilma source or LLM response is incomplete

## Installation

### 1. Clone and Configure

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

### 2. Build Docker Image

```bash
docker compose build
```

### 3. Login to Wilma (One-time setup)

```bash
# Run interactive login
docker compose run --rm -it ha-ai bunx --bun @wilm-ai/wilma-cli@1.6.0

# Select tenant, enter username/password
# Credentials are saved to a Docker named volume (wilmai-config)
```

### 4. Test Run

```bash
docker compose run --rm ha-ai
```

### 5. Setup Crontab

```bash
# Schedule: every hour from 6:00 to 22:00
crontab -e
# Add the following line:
0 6-22 * * * cd /path/to/ha-ai && docker compose run --rm ha-ai >> /var/log/ha-ai-wilma.log 2>&1
```

### 6. Configure HA Dashboard

See `ha_config/wilma_dashboard.yaml` — copy the Lovelace YAML configuration to
your dashboard's raw editor.

**Requirements:**

- [Card-mod](https://github.com/thomasloven/lovelace-card-mod) (install via
  HACS)

## Development (Local)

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

## Environment Variables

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

## LLM Configuration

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

Each run prints one aggregate usage line covering message preprocessing and
final calendar generation:

```text
LLM usage: 7 calls | input 18,430 (4,096 cached, 0 cache-write) | output 2,185 (1,210 reasoning) | estimated list-price cost $0.006300 USD
```

The amount is an estimated USD list-price cost, not an invoice total. Free
tiers, credits, negotiated discounts, taxes, and provider retries that do not
return usage are not reflected. Failed calls and successful responses without
usage metadata are reported as excluded. Unknown models show token usage but no
cost unless an override is configured.

The built-in catalog covers the default OpenAI and Gemini models. To correct a
rate immediately or price a private model, configure rates for the active model:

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

Built-in prices are maintained in `src/lib/llm-pricing.ts`. Update an exact
provider/model entry through a reviewed change whenever its price changes, and
update its authoritative `sourceUrl` and `verifiedAt` date at the same time.
Catalog rates older than 90 days produce a warning without blocking the run.
Pricing is never scraped or fetched at runtime.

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

## Student School Context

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

Grade and group names are strings so they can use the same terminology as the
school. The filter removes explicit audience mismatches but retains school-wide
and unclear notices to avoid hiding potentially important information. Updating
the context automatically invalidates the affected LLM summaries and calendar;
cache files do not need to be removed manually.

Student `id` values are stable local identifiers used in filenames, MQTT topics,
and Home Assistant entity IDs. They must contain lowercase letters, digits,
underscores, or hyphens and must be unique. Use `wilma_student` when the Wilma
student number/name differs from that local ID.

## Operational behavior

Each student is fetched in an isolated process with a hard timeout. A run keeps
processing other students after an error, then exits non-zero if any student
failed so cron and monitoring systems can detect degraded runs. Overlapping runs
are rejected by a lock in `DATA_DIR`. Removed students have their retained MQTT
discovery/state topics and local generated files/caches cleared on the next
successful broker connection.

Run all local checks with `bun run check`; CI also runs `bun audit`.

## Licenses & Disclaimer

This project uses the [wilm.ai](https://wilm.ai/) client library to fetch Wilma
data and its CLI for the one-time interactive login.
