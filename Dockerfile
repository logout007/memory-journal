# One image (Render, or any Docker host): the API (apps/server) plus the static recall site (apps/web).
#   docker build --build-arg VITE_GOOGLE_CLIENT_ID=<web client id> -t memory-journal .
# Secrets (JWT_SECRET, MONGODB_URI, GROQ_API_KEY) are NOT baked in; the host injects
# them as environment variables at runtime. See SETUP.md.

# ---------------------------------------------------------------- build
FROM node:22-slim AS build
WORKDIR /app
# Every workspace's package.json is needed for `npm ci` to match the lockfile,
# but only the server/web/shared workspaces are installed (not the phone app).
COPY package.json package-lock.json ./
COPY packages/crypto/package.json packages/crypto/
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
RUN npm ci --ignore-scripts -w packages/crypto -w packages/core -w apps/server -w apps/web

COPY packages/crypto packages/crypto
COPY packages/core packages/core
COPY apps/server apps/server
COPY apps/web apps/web
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
RUN test -n "$VITE_GOOGLE_CLIENT_ID" || (echo "Pass --build-arg VITE_GOOGLE_CLIENT_ID=<web OAuth client id>" && exit 1)
RUN npm run build -w @memory-journal/crypto -w @memory-journal/core \
 && npm run build -w memory-journal-web \
 && npm run build -w memory-journal-server

# ---------------------------------------------------------------- runtime
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/crypto/package.json packages/crypto/
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
RUN npm ci --omit=dev --ignore-scripts -w apps/server && npm cache clean --force

COPY --from=build /app/packages/crypto/dist packages/crypto/dist
COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist

ENV WEB_DIR=/app/apps/web/dist \
    PORT=8080 \
    TRUST_PROXY=1
EXPOSE 8080
USER node
CMD ["node", "apps/server/dist/index.js"]
