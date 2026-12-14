FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY src ./src
# IMAP UIDs and bridge-kept flags live in a small SQLite file here (mount a volume).
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 1993 1143 1995 1110 1465 1587
CMD ["node", "src/index.js"]
