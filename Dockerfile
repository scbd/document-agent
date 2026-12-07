FROM node:26-alpine

ENV NODE_ENV=production
WORKDIR /usr/src/app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY main.js ./

# Passed by the build workflow so a running container can be traced back to its commit.
ARG COMMIT=unknown
ENV COMMIT=$COMMIT

USER node
EXPOSE 8080

CMD ["node", "main.js"]
