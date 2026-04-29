FROM oven/bun:1-slim AS base
WORKDIR /app

# Install Bun dependencies
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Copy source code
COPY src/ ./src/
COPY tsconfig.json ./

# Create data directory
RUN mkdir -p /app/data/wilma

# Volumes for persistent data
VOLUME /app/data
VOLUME /root/.config/wilmai

# Set timezone
ENV TZ=Europe/Helsinki

# Default: run Wilma integration
CMD ["bun", "run", "src/integrations/wilma/index.ts"]
