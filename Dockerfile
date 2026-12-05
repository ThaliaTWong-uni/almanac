FROM node:24-alpine
WORKDIR /app
COPY package.json server.js db.js ai-extractor.js ./
COPY public ./public
ENV HOST=0.0.0.0
ENV PORT=3456
ENV DATA_DIR=/data
EXPOSE 3456
CMD ["node", "server.js"]
