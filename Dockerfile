FROM oven/bun:1-slim AS base
WORKDIR /app

# The entrypoint fixes volume ownership before dropping privileges.
RUN apt-get update \
    && apt-get install -y --no-install-recommends gosu \
    && rm -rf /var/lib/apt/lists/*

COPY --chown=bun:bun package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY --chown=bun:bun src/ ./src/
COPY --chown=bun:bun tsconfig.json ./
COPY --chown=root:root docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN mkdir -p /app/data/wilma /home/bun/.config/wilmai \
    && chown -R bun:bun /app/data /home/bun/.config \
    && chmod 700 /app/data/wilma /home/bun/.config/wilmai

VOLUME /app/data
VOLUME /home/bun/.config/wilmai

ENV TZ=Europe/Helsinki
ENV XDG_CONFIG_HOME=/home/bun/.config

RUN chmod 755 /usr/local/bin/docker-entrypoint.sh

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]

CMD ["bun", "run", "src/integrations/wilma/index.ts"]
