# Year-in-Review Analyst: one image, one process (API + built frontend), SQLite on a volume.
# Build on the same CPU type you will run on (arm64 for Oracle's free Ampere VMs; this Mac is arm64 too).

# ---- build: install everything, compile frontend + backend, then drop dev dependencies ----
FROM node:20-bookworm-slim AS build
# better-sqlite3 is a native module with no prebuilt binary for every CPU/Node combination (arm64 included), so it compiles here.
# These tools exist only in this build stage; the runtime image below does not contain them.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
# The cache mount keeps npm's download cache between builds, so even a dependency change re-downloads very little.
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime: only what is needed to run ----
FROM node:20-bookworm-slim
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/app.db
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/backend/package.json backend/
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/frontend/dist frontend/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
WORKDIR /app/backend
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
