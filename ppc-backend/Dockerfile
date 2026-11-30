# Broker MQTT de las placas (ver README.md). Lo levanta infra/vps/compose.yml.
FROM node:22-alpine
WORKDIR /app
RUN npm install -g pnpm@10.11.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY broker.mjs devices.mjs ./
ENV NODE_ENV=production
USER node
CMD ["node", "broker.mjs"]
