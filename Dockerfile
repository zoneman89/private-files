FROM node:22-alpine
WORKDIR /app
# the app is built and signed before deploy (npm run deploy); the image only serves dist/
COPY serve.mjs headers.mjs ./
COPY dist ./dist
ENV HOST=0.0.0.0 PORT=8080 NODE_ENV=production
USER node
EXPOSE 8080
CMD ["node", "serve.mjs"]
