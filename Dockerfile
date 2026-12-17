# Nimbus server with Chromium for the remote browser.
FROM mcr.microsoft.com/playwright:v1.66.0-noble
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV NODE_ENV=production PORT=8080 NIMBUS_DATA=/data
VOLUME /data
EXPOSE 8080
USER pwuser
CMD ["node", "server/index.js"]
