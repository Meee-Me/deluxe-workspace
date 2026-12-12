/// <reference path="../pb_data/types.d.ts" />
// Creates Deluxe Workspace's collections the first time PocketBase starts. No access rules: only the server (a superuser) can read or write.
migrate((app) => {
  const make = (name, fields, indexes) => app.save(new Collection({ type: 'base', name, fields, indexes: indexes.map((i) => i.replace('$', name)) }));
  const t = (name) => ({ type: 'text', name });
  make('projects', [t('name'), t('owner'), t('repo'), t('prod_branch'), t('token_hash'), { type: 'number', name: 'created_at' }],
    ['CREATE UNIQUE INDEX idx_$_name ON $ (name)', 'CREATE INDEX idx_$_owner ON $ (owner)', 'CREATE INDEX idx_$_token ON $ (token_hash)']);
  make('deployments', [t('project'), t('did'), t('branch'), t('sha'), t('status'), { type: 'text', name: 'log', max: 0 }, { type: 'json', name: 'manifest', maxSize: 5000000 }, t('rules'), { type: 'number', name: 'created_at' }],
    ['CREATE UNIQUE INDEX idx_$_did ON $ (project, did)']);
  make('aliases', [t('label'), t('project'), t('deployment_id')],
    ['CREATE UNIQUE INDEX idx_$_label ON $ (label)', 'CREATE INDEX idx_$_project ON $ (project)']);
  make('files', [t('project'), t('hash'), { type: 'file', name: 'file', maxSelect: 1, maxSize: 26214400 }],
    ['CREATE UNIQUE INDEX idx_$_key ON $ (project, hash)']);
}, (app) => {
  for (const n of ['files', 'aliases', 'deployments', 'projects']) app.delete(app.findCollectionByNameOrId(n));
});
