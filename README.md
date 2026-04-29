# ha-ai

LLM-powered Home Assistant integrations. A modular TypeScript/Bun platform that
fetches data from various sources, processes it with an LLM, and publishes the
results to Home Assistant via MQTT.

## Integrations

### Wilma - School Data

Fetches children's school data from [Wilma](https://www.wilm.ai/) and generates
a condensed view for a kitchen wall display (e.g., Shelly Wall Display X2i).

**What it does:**

- Fetches schedules, exams, homework, messages, and news from Wilma
- Calculates homework deadlines based on the schedule
- Summarizes teacher messages into a concise calendar using an LLM (Gemini)
- Publishes the result to Home Assistant as Markdown cards via MQTT

## Installation

### 1. Clone and Configure

```bash
git clone <repo>
cd ha-ai

# Copy configuration templates
cp .env.example .env
cp config/config.example.yaml config/config.yaml

# Edit .env: GEMINI_API_KEY, MQTT settings
# Edit config/config.yaml: children's names
```

### 2. Build Docker Image

```bash
docker compose build
```

### 3. Login to Wilma (One-time setup)

```bash
# Run interactive login
docker compose run --rm -it ha-ai sh -c "bunx --bun wilmai"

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

# Type-check
bun run typecheck

# Tests
bun test
```

## Environment Variables

| Variable         | Required | Description                                 |
| ---------------- | -------- | ------------------------------------------- |
| `GEMINI_API_KEY` | ✅       | Google Gemini API key                       |
| `MQTT_HOST`      | ✅       | MQTT broker address                         |
| `MQTT_PORT`      |          | MQTT port (default: 1883)                   |
| `MQTT_USERNAME`  | ✅       | MQTT username                               |
| `MQTT_PASSWORD`  | ✅       | MQTT password                               |
| `DATA_DIR`       |          | Data directory path (default: ./data/wilma) |

## Licenses & Disclaimer

This project uses the [wilm.ai](https://wilm.ai/) CLI tool to fetch Wilma data.
