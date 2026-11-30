FROM node:20-bookworm-slim

WORKDIR /app

# OpenSSL is required by Prisma query engines on Debian slim images
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci

COPY prisma ./prisma
COPY prisma.config.ts ./prisma.config.ts

# Provide a dummy URL at build time so prisma.config.ts can resolve env("DATABASE_URL")
RUN DATABASE_URL="postgresql://postgres:postgres@localhost:5432/bol_khata?schema=public" npx prisma generate

COPY server.js ./server.js
COPY src ./src

EXPOSE 5001

CMD ["sh", "-c", "npx prisma migrate deploy && npm start"]
