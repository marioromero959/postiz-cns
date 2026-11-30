# Servicio de render de Remotion para Postiz (uso interno, sin puertos publicados)
FROM node:22-bookworm-slim

# Librerías que necesita Chrome Headless Shell (lista de la documentación de Remotion) + fuentes con emojis
RUN apt-get update && apt-get install -y --no-install-recommends \
      libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev \
      libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
      fonts-noto-color-emoji ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
RUN npx remotion browser ensure

COPY tsconfig.json ./
COPY public ./public
COPY src ./src
COPY server ./server
RUN npx remotion bundle src/index.ts --out-dir=build
# Reproductor del editor de Postiz (misma composición que el render, así la vista previa es idéntica)
RUN npx esbuild src/player/main.tsx --bundle --minify --format=iife --jsx=automatic --target=es2020 \
      --define:process.env.NODE_ENV='"production"' --outfile=player-dist/player.js \
    && cp src/player/index.html player-dist/

ENV NODE_ENV=production PORT=3000 OUTPUT_DIR=/tmp/renders
USER node
EXPOSE 3000
CMD ["node", "server/server.mjs"]
