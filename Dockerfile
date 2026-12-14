# Runs the TailWatch bot 24/7 on any container host (Railway, Render, Fly.io, a VPS with Docker).
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
# History lives in SQLite. Mount a persistent volume at /data or the baselines reset on every deploy.
ENV DB_PATH=/data/tailwatch.db
VOLUME ["/data"]
CMD ["npm", "start"]
