# Web (Next.js) production image: standalone-ish build run by node.
FROM node:24-alpine AS build
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN corepack enable && pnpm install --frozen-lockfile
COPY apps/web apps/web
COPY packages/shared packages/shared
# API_INTERNAL_URL is baked into the server runtime rewrites, not the client bundle.
ARG API_INTERNAL_URL=http://api:3000
ENV API_INTERNAL_URL=$API_INTERNAL_URL
RUN cd apps/web && pnpm build

FROM node:24-alpine
WORKDIR /repo
ENV NODE_ENV=production
# Non-root user (node is precreated in the official image): least privilege at runtime.
USER node
COPY --from=build --chown=node:node /repo/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/web/node_modules ./apps/web/node_modules
COPY --from=build --chown=node:node /repo/packages/shared ./packages/shared
COPY --from=build --chown=node:node /repo/apps/web/.next ./apps/web/.next
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
COPY --from=build --chown=node:node /repo/apps/web/package.json ./apps/web/package.json
COPY --from=build --chown=node:node /repo/apps/web/next.config.ts ./apps/web/next.config.ts
WORKDIR /repo/apps/web
EXPOSE 5000
CMD ["pnpm", "start"]
