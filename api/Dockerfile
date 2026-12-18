# ---- Stage 1: build the TypeScript app ----
FROM node:22-alpine AS build
WORKDIR /app

# Install all dependencies (including dev) using the lockfile, for a repeatable build
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# Keep only production dependencies for the final image
RUN npm prune --omit=dev

# ---- Stage 2: small runtime image ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# The simple web page, served by the API
COPY --from=build /app/public ./public

# Don't run as root inside the container
USER node

EXPOSE 3000

# Docker marks the container unhealthy if /health stops answering 200
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["node", "dist/main.js"]
