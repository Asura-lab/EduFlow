FROM node:24-alpine AS build
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN corepack enable && pnpm install --frozen-lockfile
COPY apps/api apps/api
COPY packages/shared packages/shared
RUN cd apps/api && pnpm build

FROM node:24-alpine
WORKDIR /repo
ENV NODE_ENV=production
# Non-root user (node is precreated in the official image): least privilege at runtime.
USER node
COPY --from=build --chown=node:node /repo/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=node:node /repo/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=build --chown=node:node /repo/apps/api/dist ./apps/api/dist
COPY --from=build --chown=node:node /repo/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=node:node /repo/packages/shared ./packages/shared
WORKDIR /repo/apps/api
EXPOSE 3000
CMD ["node", "dist/main.js"]
