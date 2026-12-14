FROM alpine:3.24
RUN apk add --no-cache asterisk asterisk-sample-config nodejs
WORKDIR /probe
COPY --from=ws / ./node_modules/ws/
COPY . ./telephony/
CMD ["node", "telephony/qa/loopback.mjs"]
