FROM node:22-alpine

WORKDIR /app

# Install dependencies first (layer cache)
COPY package.json ./
RUN npm install --omit=dev

# Copy source
COPY src/ ./src/

# SSE transport — expose HTTP port
EXPOSE 3000

CMD ["node", "src/index.js"]
