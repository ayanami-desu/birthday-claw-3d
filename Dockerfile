FROM node:24-alpine AS builder
WORKDIR /app

# Optional China npm mirror for fast domestic Docker builds:
# ARG NPM_REGISTRY=https://registry.npmmirror.com
# RUN npm config set registry ${NPM_REGISTRY}

COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm install --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

VOLUME ["/app/data"]
EXPOSE 3000

CMD ["npm", "start"]
