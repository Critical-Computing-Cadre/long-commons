# The Long Commons: the command line and the admin app, in one image. See docs/guides/self-hosting.md.
# The base image is named by its digest as well as its tag, so the same bytes are built every time.
FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS build
# pnpm comes through corepack, which checks the download against this hash. The version is the one
# in package.json's packageManager.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm && corepack install --global pnpm@12.16.1+sha512.091d1dee7927575661b25dab3c2ae31cafc1c54d6b71ed6a6600cf0c1cb10434a447eae14015f1b23e2e6bedeed79df94a932e2164d2832280dce3fb32f656d1
WORKDIR /app
# .dockerignore decides what gets here, and never .env.
COPY . .
# Everything, to build the admin app's pages.
RUN pnpm install --frozen-lockfile && pnpm --filter @long-commons/admin build

FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS install
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm && corepack install --global pnpm@12.16.1+sha512.091d1dee7927575661b25dab3c2ae31cafc1c54d6b71ed6a6600cf0c1cb10434a447eae14015f1b23e2e6bedeed79df94a932e2164d2832280dce3fb32f656d1
WORKDIR /app
COPY . .
# Node runs the TypeScript directly, so there's no build step: only what the command line needs.
RUN pnpm install --frozen-lockfile --prod --filter "@long-commons/commons..."

FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
ENV NODE_ENV=production
WORKDIR /app
COPY --from=install /app .
COPY --from=build /app/packages/admin/dist packages/admin/dist
USER node
EXPOSE 5190
# Any command: `docker compose exec commons node packages/commons/src/cli.ts <command>`.
ENTRYPOINT ["node", "packages/commons/src/cli.ts"]
CMD ["admin", "--listen", "0.0.0.0", "--port", "5190"]
