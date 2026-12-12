FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY collector/package.json collector/tsconfig.json ./collector/
COPY worker/package.json ./worker/
COPY web/package.json ./web/

RUN npm ci --workspace=@metr-by/shared --workspace=@metr-by/collector --include-workspace-root=true

COPY packages/shared/src ./packages/shared/src
COPY collector/src ./collector/src

RUN npm run build --workspace=@metr-by/shared && npm run build --workspace=@metr-by/collector
RUN npm prune --omit=dev --workspace=@metr-by/shared --workspace=@metr-by/collector --include-workspace-root=false

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/collector/package.json ./collector/package.json
COPY --from=builder /app/collector/dist ./collector/dist

USER node
ENTRYPOINT ["node", "collector/dist/src/index.js"]
CMD ["--mode=inc"]
