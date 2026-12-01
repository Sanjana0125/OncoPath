const { createProxyMiddleware } = require('http-proxy-middleware');

/**
 * Proxies relative /api requests from the React dev server (port 3000, including
 * VS Code devtunnels.ms port forwarding) to the private Node.js backend on port 5000.
 * Using setupProxy.js instead of package.json "proxy" keeps CRA dev-server access
 * working across forwarded tunnel hostnames without adding extra dependencies.
 */
module.exports = function (app) {
  app.use(
    createProxyMiddleware('/api', {
      target: process.env.REACT_APP_PROXY_TARGET || 'http://localhost:5000',
      changeOrigin: true,
      xfwd: true,
    })
  );
};
