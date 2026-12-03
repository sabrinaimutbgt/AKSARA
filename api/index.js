const app = require('../apps');

module.exports = (req, res) => {
  const rewrittenUrl = new URL(req.url, 'http://localhost');
  const apiPath = rewrittenUrl.searchParams.get('__vercel_api_path');
  if (!apiPath) {
    throw new Error('Vercel API rewrite did not provide the original path.');
  }
  rewrittenUrl.searchParams.delete('__vercel_api_path');
  req.url = `${apiPath}${rewrittenUrl.search}`;
  return app(req, res);
};
