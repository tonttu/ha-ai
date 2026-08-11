FROM oven/bun:1-slim AS base
WORKDIR /app

# Drop privileges after repairing persistent-volume ownership.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gosu \
    && rm -rf /var/lib/apt/lists/*

# Install Bun dependencies
COPY --chown=bun:bun package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Copy source code
COPY --chown=bun:bun src/ ./src/
COPY --chown=bun:bun tsconfig.json ./
COPY --chown=root:root docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Run with an unprivileged account and private persistent directories.
RUN mkdir -p /app/data/wilma /home/bun/.config/wilmai \
    && chown -R bun:bun /app/data /home/bun/.config \
    && chmod 700 /app/data/wilma /home/bun/.config/wilmai

# Volumes for persistent data
VOLUME /app/data
VOLUME /home/bun/.config/wilmai

# Set timezone
ENV TZ=Europe/Helsinki
ENV XDG_CONFIG_HOME=/home/bun/.config

RUN chmod 755 /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

# Default: run Wilma integration
CMD ["bun", "run", "src/integrations/wilma/index.ts"]
