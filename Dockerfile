# Runs the TailWatch bot 24/7 on any container host (Railway, Render, Fly.io, a VPS with Docker).
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
# History lives in SQLite at /data. Attach a persistent volume mounted at /data in your host's dashboard
# (Railway rejects the Docker volume instruction, so none is used here), or the baselines reset on every deploy.
ENV DB_PATH=/data/tailwatch.db
CMD ["npm", "start"]
