const { open } = require('lmdb');
const path = require('path');
const WEB = require('../../CONFIG/WEB.js');

const db = open({
  path: WEB.LMDB.path,
  mapSize: Number(WEB.LMDB.mapSizeGB || 2) * 1024 * 1024 * 1024,
  compression: WEB.LMDB.compress !== false
});

const stores = {
  serp: db.openDB({ name: 'serp' }),
  page: db.openDB({ name: 'page' }),
  article: db.openDB({ name: 'article' }),
  keywords: db.openDB({ name: 'keywords' })
};

module.exports = { db, stores };
