FROM node:22-slim

WORKDIR /app

RUN npm install -g pnpm@12.14.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json .npmrc ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY apps/api/src ./apps/api/src

RUN pnpm install --frozen-lockfile --filter @safereturn/shared --filter @safereturn/api --allow-build=esbuild
RUN pnpm --filter @safereturn/shared build && pnpm --filter @safereturn/api build

ENV NODE_ENV=production
ENV PORT=3001
ENV HOST=0.0.0.0
ENV SAFERETURN_DB_PATH=/data/safereturn.db

RUN mkdir -p /data

EXPOSE 3001

CMD ["node", "apps/api/dist/server.js"]
