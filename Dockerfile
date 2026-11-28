FROM node:20-alpine

WORKDIR /app

# Install dependencies first for layer caching
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Copy source and build production bundle
COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV ECHO_ALLOW_UNAUTHENTICATED_REMOTE=1

EXPOSE 3000

CMD ["node", "server/index.mjs"]
