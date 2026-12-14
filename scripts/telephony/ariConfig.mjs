// The standard Asterisk HTTP port is already in use on the CRM host.
export const defaultAriPort = 18088
export const localAriUrl = (port = defaultAriPort) =>
  `http://127.0.0.1:${port}/ari`
