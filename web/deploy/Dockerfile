# The server (web/server/) in the pinned Node image. The site is not in the image: it is
# mounted read-only from /srv/modellvisaren/site, where each deploy adds its version's
# folder (web/deploy/publish-site.mjs), so a page left open keeps its own files.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}
WORKDIR /srv/app
COPY server/ ./server/
ENV MV_PORT=8080 MV_DATA=/data MV_SITE=/site
USER node
EXPOSE 8080
CMD ["node", "server/server.mjs"]
