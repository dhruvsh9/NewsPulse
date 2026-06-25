FROM node:22-bookworm-slim AS deps

WORKDIR /app/web

COPY web/package*.json ./
RUN npm ci

FROM node:22-bookworm-slim AS build

WORKDIR /app/web

ENV NEXT_TELEMETRY_DISABLED=1

COPY --from=deps /app/web/node_modules ./node_modules
COPY web ./
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app/web

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000

COPY --from=build /app/web ./

EXPOSE 3000

CMD ["npm", "start"]
