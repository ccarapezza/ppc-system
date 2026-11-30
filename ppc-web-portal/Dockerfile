# Portal PPC para producción (lo levanta infra/vps/compose.yml).
# Las NEXT_PUBLIC_* quedan fijas en el código del navegador al compilar, por
# eso son argumentos de build; los secretos del servidor van al arrancar.
FROM node:22-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@10.11.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
ARG NEXT_PUBLIC_OIDC_AUTHORITY
ARG NEXT_PUBLIC_OR_API_URL
ARG NEXT_PUBLIC_OIDC_CLIENT_ID=ppc-portal
ARG NEXT_PUBLIC_OR_REALM=ppc
ENV NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN test -n "$NEXT_PUBLIC_OIDC_AUTHORITY" && test -n "$NEXT_PUBLIC_OR_API_URL" && pnpm build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
