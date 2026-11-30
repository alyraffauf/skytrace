# Builds the app and a single-file server, then runs them on a slim Bun image.
FROM docker.io/oven/bun:1.4.4 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build && bun build server.ts --target=bun --outfile=server.js

FROM docker.io/oven/bun:1.4.4-slim
WORKDIR /app
COPY --from=build /app/dist dist
COPY --from=build /app/server.js server.js
# Port 80, as the previous nginx image served. Docker and Podman let containers bind low ports
# without root, so the server still runs as the unprivileged bun user.
ENV PORT=80
EXPOSE 80
USER bun
CMD ["bun", "server.js"]
