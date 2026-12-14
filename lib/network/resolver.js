// Builds the network part of a send policy for one environment: proxy and TLS options. Used by request:run and token:fetch.
const { chooseProxy } = require('./proxy');

/**
 * @param {{certStore: object, resolveSystemProxy?: (url: string) => Promise<string>}} deps
 */
function createNetworkResolver({ certStore, resolveSystemProxy }) {
  return {
    /** @returns {Promise<{proxy?: object, proxySource?: string, tls?: object}>} nothing extra when no option applies */
    async forRequest(env, url) {
      const out = {};
      let system = '';
      if (resolveSystemProxy && !(env && env.proxyUrl)) {
        try { system = await resolveSystemProxy(url); } catch { system = ''; }
      }
      const { proxy, source } = chooseProxy({ url, environmentProxy: env && env.proxyUrl, noProxy: env && env.noProxy, systemProxy: system });
      if (proxy) { out.proxy = proxy; out.proxySource = source; }
      if (/^https:/i.test(url) && certStore) out.tls = certStore.tlsOptions(env && env.clientCertificateId);
      return out;
    },
  };
}

module.exports = { createNetworkResolver };
